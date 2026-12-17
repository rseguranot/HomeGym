import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPhotoTransport, type PhotoClient, type PhotoSession } from '../../server/photos/transport'
import { progressPhotos, type PhotoTransport } from '../../server/photos'
import { createAccount, familyKey, joinFamily, linkAccount, type Family } from '../../server/accounts/model'
import { memoryStore } from '../../server/store'

const now = Date.parse('2026-12-17T12:00:00Z')
const bucket = 'piloto-ficticio'
const roleArn = 'arn:aws:iam::000000000000:role/PilotoFicticio'
const profile = 'aaaaaaaa-1234-4321-8000-abcdef123456'
const photo = 'bbbbbbbb-1234-4321-9000-abcdef123456'
const key = `progress/v1/${profile}/${photo}`
const object = { Bucket: bucket, ExpectedBucketOwner: '000000000000', Key: key }
const denied = { status: 503, message: 'No se pudo completar la operación con la foto.' }
const ok = { $metadata: { httpStatusCode: 200 }, ServerSideEncryption: 'AES256' }
const missing = { $metadata: { httpStatusCode: 404 }, name: 'NoSuchKey' }
const precondition = { $metadata: { httpStatusCode: 412 }, name: 'PreconditionFailed' }
const conditional = { singleAttemptPut: true, conditionalDelete: true } as const

// PNG sintético de un píxel.
function file() {
  const bytes = new Uint8Array(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC',
    'base64',
  ))
  return { bytes, format: 'png' as const }
}
function target<A extends 'GetObject' | 'PutObject' | 'DeleteObject'>(hgAction: A) {
  return { key, tags: { hgAction, hgProfileId: profile, hgPhotoId: photo } }
}
function upload(): Parameters<PhotoTransport['put']>[0] {
  return {
    ...target('PutObject'), deadline: now + 60_000, IfNoneMatch: '*', ServerSideEncryption: 'AES256', file: file(),
  }
}
function setup() {
  const Body = file().bytes
  const response = { ...ok, ContentType: 'image/png', ContentLength: Body.length, Body }
  const putObject = vi.fn<PhotoSession['putObject']>().mockResolvedValue({ ...ok, ETag: 'recibo' })
  const getObject = vi.fn<PhotoSession['getObject']>().mockResolvedValue(response)
  const deleteObject = vi.fn<PhotoSession['deleteObject']>().mockResolvedValue({ $metadata: { httpStatusCode: 204 } })
  const session = { putObject, getObject, deleteObject }
  const assumeRole = vi.fn<PhotoClient['assumeRole']>().mockResolvedValue(session)
  const options = { enabled: true, roleArn, bucket, client: { assumeRole } }
  const transport = createPhotoTransport(options)
  return { transport, options, session, response, assumeRole, putObject, getObject, deleteObject }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
})
afterEach(() => { vi.useRealTimers() })

describe('Transporte privado de fotos', () => {
  it('permanece cerrado por defecto y rechaza destinos o límites inválidos antes de pedir sesión', async () => {
    const { options, assumeRole } = setup()
    const read = target('GetObject')
    await expect(createPhotoTransport().get(read)).rejects.toMatchObject(denied)
    for (const override of [
      { enabled: undefined }, { enabled: false }, { bucket: 'https://example.test' }, { bucket: 'bucket/ruta' },
      { roleArn: '*' }, { roleArn: roleArn + '/*' }, { timeoutMs: 0 }, { timeoutMs: 60_001 },
    ]) {
      const transport = createPhotoTransport({ ...options, ...override })
      await expect(transport.get(read)).rejects.toMatchObject(denied)
      await expect(transport.put(upload())).rejects.toMatchObject(denied)
      await expect(transport.delete(target('DeleteObject'))).rejects.toMatchObject(denied)
    }
    expect(assumeRole).not.toHaveBeenCalled()
  })

  it('comprueba acción, tres etiquetas exactas, UUID v4 canónicos y clave sin rutas alternativas', async () => {
    const { transport, assumeRole } = setup()
    const read = target('GetObject')
    for (const change of [
      { key: key.replace(profile, photo) }, { key: key + '/..' }, { key: key + '?versionId=1' },
      { key: key.replace(photo, photo.toUpperCase()), tags: { ...read.tags, hgPhotoId: photo.toUpperCase() } },
      { key: key.replace(profile, '*'), tags: { ...read.tags, hgProfileId: '*' } },
      { tags: { ...read.tags, hgAction: 'DeleteObject' } }, { tags: { ...read.tags, extra: true } },
      { tags: { ...read.tags, hgPhotoId: profile } }, { tags: { hgProfileId: profile } },
      { tags: null }, { Bucket: 'otro' }, { deadline: now + 10 },
    ]) {
      await expect(transport.get({ ...read, ...change } as typeof read)).rejects.toMatchObject(denied)
    }
    await expect(transport.delete({ ...target('DeleteObject'), key: '../' + key })).rejects.toMatchObject(denied)
    expect(assumeRole).not.toHaveBeenCalled()
  })

  it('rechaza sobrescrituras, cifrado alterado, imágenes inválidas y plazos ajenos al índice', async () => {
    const { transport, assumeRole } = setup()
    for (const change of [
      { IfNoneMatch: undefined }, { IfNoneMatch: 'otro' }, { ServerSideEncryption: 'otra' }, { ACL: 'otra' },
      { deadline: now }, { deadline: now - 1 }, { deadline: now + 60_001 }, { deadline: NaN },
      { deadline: undefined }, { deadline: now + 0.5 }, { file: { ...file(), bytes: new Uint8Array(4) } },
    ]) {
      await expect(transport.put({ ...upload(), ...change } as ReturnType<typeof upload>)).rejects.toMatchObject(denied)
    }
    expect(assumeRole).not.toHaveBeenCalled()
  })

  it('aísla cada sesión y envía solo el objeto y las cabeceras permitidas, sin referencias mutables', async () => {
    const { transport, assumeRole, putObject, getObject, deleteObject } = setup()
    const request = upload()
    const write = transport.put(request)
    request.file.bytes.fill(0)
    request.key = 'otra'
    request.tags.hgProfileId = photo
    await write
    expect(await transport.get(target('GetObject'))).toEqual(file())
    await transport.delete(target('DeleteObject'))
    const calls = assumeRole.mock.calls
    expect(calls).toHaveLength(3)
    expect(new Set(calls.map(([input]) => input.RoleSessionName)).size).toBe(3)
    for (const [index, action] of ['PutObject', 'GetObject', 'DeleteObject'].entries()) {
      const [input, call] = calls[index]
      expect(input).toEqual({
        RoleArn: roleArn, RoleSessionName: expect.stringMatching(/^[0-9a-f-]{36}$/),
        Tags: [
          { Key: 'hgProfileId', Value: profile }, { Key: 'hgPhotoId', Value: photo }, { Key: 'hgAction', Value: action },
        ],
      })
      expect(call.deadline).toBe(now + 15_000)
      expect(call.abortSignal.aborted).toBe(false)
    }
    expect(putObject).toHaveBeenCalledWith({
      ...object, Body: file().bytes, ContentType: 'image/png', ContentLength: file().bytes.length,
      IfNoneMatch: '*', ServerSideEncryption: 'AES256', CacheControl: 'private, no-store',
    }, calls[0][1])
    expect(getObject).toHaveBeenCalledWith(object, calls[1][1])
    expect(deleteObject).toHaveBeenCalledWith(object, calls[2][1])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('exige confirmación de almacenamiento y elimina los detalles privados de los errores', async () => {
    const { transport, putObject, assumeRole } = setup()
    for (const partial of [
      { ...ok, ETag: '' }, { ...ok, ETag: 'recibo', ServerSideEncryption: undefined },
      { ...ok, ETag: 'recibo', $metadata: { httpStatusCode: 202 } },
    ]) {
      putObject.mockResolvedValueOnce(partial)
      await expect(transport.put(upload())).rejects.toMatchObject(denied)
    }
    assumeRole.mockRejectedValueOnce(new Error('Sesión privada ' + roleArn))
    await expect(transport.get(target('GetObject'))).rejects.toMatchObject(denied)
    putObject.mockRejectedValueOnce(new Error('Error privado en ' + key))
    await expect(transport.put(upload())).rejects.toMatchObject(denied)
  })

  it('lee por partes, rechaza descargas truncadas y corta el exceso incluso si el tamaño declarado es falso', async () => {
    const { transport, getObject, response } = setup()
    const { Body } = response
    const read = () => transport.get(target('GetObject'))
    async function* chunks() {
      yield Body.subarray(0, 15)
      yield Body.subarray(15)
    }
    getObject.mockResolvedValueOnce({ ...response, Body: chunks() })
    expect(await read()).toEqual(file())
    const next = vi.fn()
    async function* oversized() {
      yield Body
      yield new Uint8Array(1)
      next()
    }
    for (const bad of [
      { ContentLength: 2 * 1024 * 1024 + 1 }, { ContentLength: undefined }, { ContentLength: Body.length + 1 },
      { ContentType: 'image/jpeg' }, { ContentType: 'image/svg+xml' }, { ServerSideEncryption: undefined },
      { $metadata: { httpStatusCode: 206 } }, { Body: undefined }, { Body: oversized() },
    ]) {
      getObject.mockResolvedValueOnce({ ...response, ...bad })
      await expect(read()).rejects.toMatchObject(denied)
      expect(getObject.mock.calls.at(-1)![1].abortSignal.aborted).toBe(true)
    }
    expect(next).not.toHaveBeenCalled()
  })

  it('solo considera idempotente la ausencia del objeto y conserva los demás errores de borrado', async () => {
    const { transport, deleteObject } = setup()
    const drop = () => transport.delete(target('DeleteObject'))
    deleteObject.mockRejectedValueOnce(missing)
    await expect(drop()).resolves.toBeUndefined()
    for (const failure of [
      { ...missing, name: 'NoSuchBucket' }, { ...missing, name: 'AccessDenied' },
      { ...missing, $metadata: { httpStatusCode: 403 } }, new Error(key),
    ]) {
      deleteObject.mockRejectedValueOnce(failure)
      await expect(drop()).rejects.toMatchObject(denied)
    }
    deleteObject.mockResolvedValueOnce({ $metadata: { httpStatusCode: 202 } })
    await expect(drop()).rejects.toMatchObject(denied)
  })

  it('expone el borrado condicional solo al declarar ambas capacidades y habilitar el transporte', () => {
    const { options, transport } = setup()
    expect(transport.deleteIfPresent).toBeUndefined()
    for (const capabilities of [{ singleAttemptPut: true } as const, { conditionalDelete: true } as const]) {
      expect(createPhotoTransport({ ...options, client: { ...options.client, capabilities } }).deleteIfPresent).toBeUndefined()
    }
    const client = { ...options.client, capabilities: conditional }
    expect(createPhotoTransport({ ...options, client, enabled: false }).deleteIfPresent).toBeUndefined()
    expect(createPhotoTransport({ ...options, client }).deleteIfPresent).toBeTypeOf('function')
  })

  it('envía If-Match con la clave y sesión exactas y solo admite 204 sin versiones como borrado', async () => {
    const { options, assumeRole, deleteObject, getObject, putObject } = setup()
    const { deleteIfPresent } = createPhotoTransport({ ...options, client: { ...options.client, capabilities: conditional } })
    const request = target('DeleteObject')
    await expect(deleteIfPresent!({ ...request, key: '../' + key })).rejects.toMatchObject(denied)
    expect(assumeRole).not.toHaveBeenCalled()
    await expect(deleteIfPresent!(request)).resolves.toBe('deleted')
    expect(assumeRole).toHaveBeenCalledExactlyOnceWith({
      RoleArn: roleArn, RoleSessionName: expect.any(String),
      Tags: [
        { Key: 'hgProfileId', Value: profile }, { Key: 'hgPhotoId', Value: photo },
        { Key: 'hgAction', Value: 'DeleteObject' },
      ],
    }, expect.any(Object))
    expect(deleteObject).toHaveBeenCalledExactlyOnceWith({ ...object, IfMatch: '*' }, assumeRole.mock.calls[0][1])
    for (const result of [
      { $metadata: { httpStatusCode: 202 } },
      { $metadata: { httpStatusCode: 204 }, DeleteMarker: true },
      { $metadata: { httpStatusCode: 204 }, VersionId: 'version-ficticia' },
    ]) {
      deleteObject.mockResolvedValueOnce(result)
      await expect(deleteIfPresent!(request)).rejects.toMatchObject(denied)
    }
    expect(getObject).not.toHaveBeenCalled()
    expect(putObject).not.toHaveBeenCalled()
  })

  it('distingue la ausencia documentada de una ruta inexistente, permisos o conflictos de S3', async () => {
    const { options, deleteObject } = setup()
    const { deleteIfPresent } = createPhotoTransport({ ...options, client: { ...options.client, capabilities: conditional } })
    const drop = () => deleteIfPresent!(target('DeleteObject'))
    for (const failure of [missing, { ...missing, name: 'NotFound' }, precondition]) {
      deleteObject.mockRejectedValueOnce(failure)
      await expect(drop()).resolves.toBe('absent')
    }
    for (const failure of [
      { ...missing, name: 'NoSuchBucket' }, { ...missing, name: 'AccessDenied' },
      { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } },
      { name: 'ConditionalRequestConflict', $metadata: { httpStatusCode: 409 } },
      { ...precondition, name: 'OtroError' }, { name: 'PreconditionFailed' },
    ]) {
      deleteObject.mockRejectedValueOnce(failure)
      await expect(drop()).rejects.toMatchObject(denied)
    }
  })
})

describe('Plazo de la operación completa', () => {
  describe.each(['delete', 'deleteIfPresent'] as const)('%s', method => {
    const configured = () => {
      const fixture = setup()
      const transport = createPhotoTransport({
        ...fixture.options, client: { ...fixture.options.client, capabilities: conditional },
      })
      return { ...fixture, send: transport[method]! }
    }

    it('rechaza cancelación o vencimiento previos sin pedir una sesión', async () => {
      const { send, assumeRole, deleteObject } = configured()
      const controller = new AbortController()
      controller.abort()
      await expect(send(target('DeleteObject'), { abortSignal: controller.signal })).rejects.toMatchObject(denied)
      await expect(send(target('DeleteObject'), { deadline: now })).rejects.toMatchObject(denied)
      await expect(send(target('DeleteObject'), { deadline: NaN })).rejects.toMatchObject(denied)
      expect(assumeRole).not.toHaveBeenCalled()
      expect(deleteObject).not.toHaveBeenCalled()
    })

    it.each(['vence', 'se cancela'] as const)('no envía un DELETE si %s mientras STS está en curso', async stop => {
      const { send, assumeRole, session, deleteObject } = configured()
      const controller = new AbortController()
      let release!: (session: PhotoSession) => void
      assumeRole.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
      const deadline = now + 25
      const result = expect(send(target('DeleteObject'), { deadline, abortSignal: controller.signal }))
        .rejects.toMatchObject(denied)
      expect(assumeRole.mock.calls[0][1].deadline).toBe(deadline)
      if (stop === 'vence') await vi.advanceTimersByTimeAsync(25)
      else controller.abort()
      await result
      expect(assumeRole.mock.calls[0][1].abortSignal.aborted).toBe(true)
      release(session)
      await vi.advanceTimersByTimeAsync(1)
      expect(deleteObject).not.toHaveBeenCalled()
    })

    it('rechaza un recibo remoto al alcanzar el plazo sin depender del temporizador', async () => {
      const { send, deleteObject } = configured()
      deleteObject.mockImplementationOnce(async (_, call) => {
        vi.setSystemTime(call.deadline)
        return { $metadata: { httpStatusCode: 204 } }
      })
      await expect(send(target('DeleteObject'), { deadline: now + 25 })).rejects.toMatchObject(denied)
      expect(deleteObject.mock.calls[0][1].abortSignal.aborted).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it('no empieza una escritura si la sesión llega tarde aunque el cliente ignore la cancelación', async () => {
    const { transport, assumeRole, session, putObject } = setup()
    let release!: (session: PhotoSession) => void
    assumeRole.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const result = expect(transport.put({ ...upload(), deadline: now + 30 })).rejects.toMatchObject(denied)
    await vi.advanceTimersByTimeAsync(30)
    await result
    expect(assumeRole.mock.calls[0][1].abortSignal.aborted).toBe(true)
    release(session)
    await vi.advanceTimersByTimeAsync(1)
    expect(putObject).not.toHaveBeenCalled()
  })

  it('rechaza la confirmación al límite incluso si el temporizador no se ha ejecutado', async () => {
    const { transport, putObject } = setup()
    putObject.mockImplementationOnce(async (_, call) => {
      vi.setSystemTime(call.deadline)
      return { ...ok, ETag: 'respuesta tardía' }
    })
    await expect(transport.put(upload())).rejects.toMatchObject(denied)
    expect(putObject.mock.calls[0][1].abortSignal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancela una descarga bloqueada sin volver a iniciar el plazo al recibir las cabeceras', async () => {
    const { transport, response, getObject } = setup()
    async function* blocked() {
      yield response.Body.slice(0, 3)
      await new Promise(() => {})
    }
    getObject.mockResolvedValueOnce({ ...response, Body: blocked() })
    const result = expect(transport.get(target('GetObject'))).rejects.toMatchObject(denied)
    await vi.advanceTimersByTimeAsync(15_000)
    await result
    expect(getObject.mock.calls[0][1].abortSignal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  async function withIndex(useConditionalDelete = false) {
    const fixture = setup()
    const store = memoryStore()
    const access = { now, identity: { sub: 'demo', name: 'Ana', email: 'ana@example.test' },
      allowTeens: false, ownerSub: 'owner' }
    await store.run(async tx => {
      const account = createAccount(access.identity, 'member', 25)
      const group: Family = { id: profile, name: 'Grupo de prueba', members: [], households: [{ id: 'a', name: 'A' }] }
      joinFamily(tx, account, group, 'a')
      linkAccount(tx, account)
      tx.put(familyKey(group.id), group)
    })
    const transport = useConditionalDelete
      ? createPhotoTransport({ ...fixture.options, client: { ...fixture.options.client, capabilities: conditional } })
      : fixture.transport
    const photos = progressPhotos(store, transport)
    const entry = await photos.reserve(access, '2026-12-16')
    return { ...fixture, photos, access, entry }
  }

  it('cancela una escritura sin respuesta y conserva el trabajo hasta vencer el plazo del índice', async () => {
    const { photos, access, entry, putObject, deleteObject } = await withIndex()
    putObject.mockImplementationOnce(() => new Promise(() => {}))
    const result = expect(photos.confirm(access, entry.photoId, file())).rejects.toMatchObject(denied)
    await vi.advanceTimersByTimeAsync(15_000)
    await result
    expect(putObject.mock.calls[0][1].abortSignal.aborted).toBe(true)
    expect(await photos.list(access)).toEqual([])
    expect(await photos.retryPending()).toEqual({ pendingProfiles: 1 })
    expect(deleteObject).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(45_000)
    expect(await photos.retryPending()).toEqual({ pendingProfiles: 1 })
    expect(deleteObject).toHaveBeenCalledTimes(1)
    expect(putObject).toHaveBeenCalledTimes(1)
  })

  it('conecta el índice al cliente y conserva un borrado fallido hasta recibir confirmación', async () => {
    const { photos, access, entry, deleteObject, putObject, getObject } = await withIndex()
    expect(await photos.confirm(access, entry.photoId, file())).toEqual(entry)
    expect(await photos.read(access, entry.photoId)).toEqual({ entry, file: file() })
    deleteObject.mockRejectedValueOnce(new Error(key))
    expect(await photos.remove(access, entry.photoId)).toEqual({ pending: true })
    expect(await photos.retryPending()).toEqual({ pendingProfiles: 0 })
    expect(deleteObject).toHaveBeenCalledTimes(2)
    for (const mock of [putObject, getObject, deleteObject]) {
      expect(mock.mock.calls[0][0].Key).toBe(`progress/v1/${entry.profileId}/${entry.photoId}`)
    }
  })

  it('mantiene el PUT incierto por ausencia, conflicto, permisos y timeout hasta un 204 condicional', async () => {
    const { photos, access, entry, putObject, deleteObject } = await withIndex(true)
    putObject.mockImplementationOnce(() => new Promise(() => {}))
    const confirm = expect(photos.confirm(access, entry.photoId, file())).rejects.toMatchObject(denied)
    await vi.advanceTimersByTimeAsync(60_000)
    await confirm

    for (const failure of [
      missing, precondition,
      { name: 'ConditionalRequestConflict', $metadata: { httpStatusCode: 409 } },
      { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } },
    ]) {
      deleteObject.mockRejectedValueOnce(failure)
      expect(await photos.retryPending()).toEqual({ pendingProfiles: 1 })
    }
    let late!: (receipt: Awaited<ReturnType<PhotoSession['deleteObject']>>) => void
    deleteObject.mockImplementationOnce(() => new Promise(resolve => { late = resolve }))
    const blocked = photos.retryPending()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(await blocked).toEqual({ pendingProfiles: 1 })
    expect(deleteObject.mock.calls.at(-1)![1].abortSignal.aborted).toBe(true)
    late({ $metadata: { httpStatusCode: 204 } })
    expect(await photos.retryPending()).toEqual({ pendingProfiles: 0 })
    expect(deleteObject).toHaveBeenCalledTimes(6)
    expect(deleteObject.mock.calls.every(([request]) => request.IfMatch === '*')).toBe(true)
    expect(await photos.list(access)).toEqual([])
  })
})
