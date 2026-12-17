import { randomUUID } from 'node:crypto'
import { Denied } from '../port'
import { mealImage as validateContainer } from '../providers/meal-photo'
import type { PhotoCleanupTransport, PhotoDeleteOptions, PhotoFile, PhotoTransport } from './index'

type Request = Parameters<PhotoTransport[keyof PhotoTransport]>[0]
type Action = Request['tags']['hgAction']
type Call = Readonly<{ abortSignal: AbortSignal; deadline: number }>
type Destination = { Bucket: string; ExpectedBucketOwner: string; Key: string }
type Receipt = { $metadata: { httpStatusCode?: number } }
type DeleteReceipt = Receipt & { DeleteMarker?: boolean; VersionId?: string }
type Download = Receipt & {
  ContentType?: string
  ContentLength?: number
  ServerSideEncryption?: string
  Body?: AsyncIterable<Uint8Array> | Uint8Array
}

// El cliente enlaza una sesión nueva a las etiquetas, firma por cabecera y respeta
// el plazo absoluto incluso al reintentar. Las credenciales no salen del cliente.
// Cancelar la espera local no garantiza que una escritura remota se haya detenido.
export interface PhotoClient {
  readonly capabilities?: Readonly<{
    /** putObject envía a lo sumo una solicitud, sin reintentos ni reenvíos de transporte. */
    singleAttemptPut?: true
    /** deleteObject aplica If-Match: * y conserva el estado HTTP y el código original de S3. */
    conditionalDelete?: true
  }>
  assumeRole(input: {
    RoleArn: string; RoleSessionName: string; Tags: { Key: string; Value: string }[]
  }, call: Call): Promise<PhotoSession>
}

export interface PhotoSession {
  putObject(input: Destination & {
    Body: Uint8Array; ContentType: string; ContentLength: number
    IfNoneMatch: '*'; ServerSideEncryption: 'AES256'; CacheControl: 'private, no-store'
  }, call: Call): Promise<Receipt & { ETag?: string; ServerSideEncryption?: string }>
  getObject(input: Destination, call: Call): Promise<Download>
  deleteObject(input: Destination & { IfMatch?: '*' }, call: Call): Promise<DeleteReceipt>
}

export interface PhotoTransportOptions {
  enabled?: boolean
  bucket: string
  roleArn: string
  client: PhotoClient
  timeoutMs?: number
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const maxBytes = 2 * 1024 * 1024
const maxWriteMs = 60_000
const unavailable = () => new Denied('No se pudo completar la operación con la foto.', 503)

function exact(value: object, keys: string[]) {
  return Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

function destination(request: Request, action: Action) {
  const fields = ['key', 'tags']
  if (action === 'PutObject') fields.push('file', 'deadline', 'IfNoneMatch', 'ServerSideEncryption')
  const { tags, key } = request
  if (!exact(request, fields) || !exact(tags, ['hgProfileId', 'hgPhotoId', 'hgAction'])) throw unavailable()
  const { hgProfileId, hgPhotoId, hgAction } = tags
  if (hgAction !== action || typeof hgProfileId !== 'string' || !uuid.test(hgProfileId) ||
      typeof hgPhotoId !== 'string' || !uuid.test(hgPhotoId) ||
      key !== `progress/v1/${hgProfileId}/${hgPhotoId}`) throw unavailable()
  return {
    key,
    tags: [
      { Key: 'hgProfileId', Value: hgProfileId },
      { Key: 'hgPhotoId', Value: hgPhotoId },
      { Key: 'hgAction', Value: action },
    ],
  }
}

function checked(file: PhotoFile): PhotoFile {
  try {
    const { image } = validateContainer(file)
    return { format: image.format, bytes: image.source.bytes }
  } catch {
    throw unavailable()
  }
}

async function download(response: Download, check: () => void) {
  const { Body, ContentLength: size, ContentType: type } = response
  if (response.$metadata.httpStatusCode !== 200 || response.ServerSideEncryption !== 'AES256' ||
      (type !== 'image/png' && type !== 'image/jpeg') || !size || !Number.isSafeInteger(size) ||
      size < 1 || size > maxBytes || !Body) throw unavailable()
  const bytes = new Uint8Array(size)
  let offset = 0
  for await (const part of Body instanceof Uint8Array ? [Body] : Body) {
    check()
    if (!(part instanceof Uint8Array) || part.byteLength > size - offset) throw unavailable()
    bytes.set(part, offset)
    offset += part.byteLength
  }
  if (offset !== size) throw unavailable()
  return checked({ format: type === 'image/png' ? 'png' : 'jpeg', bytes })
}

function isMissingOnConditionalDelete(error: unknown) {
  const failure = error as { name?: string; $metadata?: { httpStatusCode?: number } } | null | undefined
  const status = failure?.$metadata?.httpStatusCode
  return (status === 404 && (failure?.name === 'NoSuchKey' || failure?.name === 'NotFound')) ||
    (status === 412 && failure?.name === 'PreconditionFailed')
}

/** Solo el adaptador de confianza del servidor puede habilitar el transporte. */
export function createPhotoTransport(options?: PhotoTransportOptions): PhotoCleanupTransport {
  const { enabled, bucket, roleArn, client, timeoutMs = 15_000 } = options ?? {}

  async function run<T>(action: Action, request: Request,
    perform: (session: PhotoSession, object: Destination, call: Call, check: () => void) => Promise<T>,
    limits?: PhotoDeleteOptions,
  ) {
    const controller = new AbortController()
    let abortSignal = controller.signal
    let onAbort: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const owner = typeof roleArn === 'string' &&
        /^arn:aws:iam::([0-9]{12}):role\/[A-Za-z0-9+=,.@_-]{1,64}$/.exec(roleArn)?.[1]
      if (enabled !== true || !owner || !roleArn || !client ||
          typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
          !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > maxWriteMs) throw unavailable()
      const { key, tags } = destination(request, action)
      const object = { Bucket: bucket, ExpectedBucketOwner: owner, Key: key }
      const now = Date.now()
      let deadline = now + timeoutMs
      if ('deadline' in request) {
        const expires = request.deadline
        if (!Number.isSafeInteger(expires) || expires <= now ||
            expires > now + maxWriteMs || request.IfNoneMatch !== '*' ||
            request.ServerSideEncryption !== 'AES256') throw unavailable()
        deadline = Math.min(deadline, expires)
      }
      if (limits?.deadline !== undefined) {
        if (!Number.isSafeInteger(limits.deadline)) throw unavailable()
        deadline = Math.min(deadline, limits.deadline)
      }
      if (limits?.abortSignal) abortSignal = AbortSignal.any([limits.abortSignal, controller.signal])
      const call = Object.freeze({ abortSignal, deadline })
      const check = () => {
        if (abortSignal.aborted || Date.now() >= deadline) throw unavailable()
      }
      const work = async () => {
        check()
        const session = await client.assumeRole({
          RoleArn: roleArn, RoleSessionName: randomUUID(), Tags: tags,
        }, call)
        check()
        const result = await perform(session, object, call, check)
        check()
        return result
      }
      check()
      // El mismo plazo y la misma señal cubren sesión, solicitud y cuerpo.
      const interruption = new Promise<never>((_, reject) => {
        onAbort = () => reject(unavailable())
        abortSignal.addEventListener('abort', onAbort, { once: true })
        timer = setTimeout(() => controller.abort(), deadline - Date.now())
      })
      return await Promise.race([interruption, work()])
    } catch {
      controller.abort()
      throw unavailable()
    } finally {
      clearTimeout(timer)
      if (onAbort) abortSignal.removeEventListener('abort', onAbort)
    }
  }

  const transport: PhotoCleanupTransport = {
    async put(request) {
      const { format, bytes } = checked(request?.file)
      return run('PutObject', request, async (session, object, call) => {
        const result = await session.putObject({
          ...object, Body: bytes, ContentLength: bytes.byteLength, ContentType: 'image/' + format,
          IfNoneMatch: '*', ServerSideEncryption: 'AES256', CacheControl: 'private, no-store',
        }, call)
        if (result.$metadata.httpStatusCode !== 200 || result.ServerSideEncryption !== 'AES256' ||
            typeof result.ETag !== 'string' || !result.ETag.trim()) throw unavailable()
      })
    },
    get(request) {
      return run('GetObject', request, async (session, object, call, check) => {
        const response = await session.getObject(object, call)
        check()
        return download(response, check)
      })
    },
    delete(request, limits) {
      return run('DeleteObject', request, async (session, object, call) => {
        try {
          const result = await session.deleteObject(object, call)
          if (result.$metadata.httpStatusCode !== 204) throw unavailable()
        } catch (error) {
          const failure = error as { name?: string; $metadata?: { httpStatusCode?: number } }
          if (failure?.name !== 'NoSuchKey' || failure.$metadata?.httpStatusCode !== 404) throw unavailable()
        }
      }, limits)
    },
  }
  if (enabled === true && client?.capabilities?.singleAttemptPut === true &&
      client.capabilities.conditionalDelete === true) {
    transport.deleteIfPresent = (request, limits) => run('DeleteObject', request, async (session, object, call) => {
      let result: DeleteReceipt
      try {
        result = await session.deleteObject({ ...object, IfMatch: '*' }, call)
      } catch (error) {
        if (isMissingOnConditionalDelete(error)) return 'absent'
        throw error
      }
      // El contrato de progreso requiere un bucket sin versiones ni marcadores.
      if (result.$metadata.httpStatusCode !== 204 || result.DeleteMarker || result.VersionId !== undefined)
        throw unavailable()
      return 'deleted'
    }, limits)
  }
  return transport
}
