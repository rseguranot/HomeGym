import { Readable } from 'node:stream'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client, type GetObjectCommandOutput, type S3ClientConfig } from '@aws-sdk/client-s3'
import { AssumeRoleCommand, STSClient, type STSClientConfig } from '@aws-sdk/client-sts'
import { Denied } from '../port'
import type { PhotoClient, PhotoSession } from './transport'

type Call = Parameters<PhotoClient['assumeRole']>[1]
type Destination = Parameters<PhotoSession['getObject']>[0]
type Action = 'GetObject' | 'PutObject' | 'DeleteObject'

export type AwsPhotoClientOptions = {
  region: string
  roleArn: string
  bucket: string
  allowedActions?: readonly Action[]
  stsRequestHandler?: STSClientConfig['requestHandler']
  s3RequestHandler?: S3ClientConfig['requestHandler']
  stsCredentials?: STSClientConfig['credentials']
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const maxBytes = 2 * 1024 * 1024
const unavailable = () => new Denied('No se pudo completar la operación con la foto.', 503)

function check(call: Call) {
  if (call.abortSignal.aborted || !Number.isSafeInteger(call.deadline) || Date.now() >= call.deadline) {
    throw unavailable()
  }
}

async function until<T>(call: Call, run: (bounded: Call) => Promise<T>): Promise<T> {
  check(call)
  const controller = new AbortController()
  const bounded = { deadline: call.deadline, abortSignal: AbortSignal.any([controller.signal, call.abortSignal]) }
  const timer = setTimeout(() => controller.abort(), call.deadline - Date.now())
  try {
    const result = await run(bounded)
    check(bounded)
    return result
  } finally {
    clearTimeout(timer)
  }
}

// Después de firmar, la siguiente etapa entrega la solicitud al handler HTTP.
function guardHttp(command: AssumeRoleCommand | PutObjectCommand | GetObjectCommand | DeleteObjectCommand, call: Call) {
  let sent = false
  const beforeSend = <Input, Output>(next: (input: Input) => Promise<Output>) => async (args: Input) => {
    check(call)
    if (sent) throw unavailable()
    sent = true
    return next(args)
  }
  command.middlewareStack.addRelativeTo(beforeSend, {
    name: 'homeGymPhotoHttpGuard', relation: 'after', toMiddleware: 'httpSigningMiddleware',
  })
}

async function collect(output: GetObjectCommandOutput, call: Call) {
  const body = output.Body
  if (!(body instanceof Readable)) throw unavailable()
  const stop = () => body.destroy()
  call.abortSignal.addEventListener('abort', stop, { once: true })
  try {
    check(call)
    const size = output.ContentLength
    if (!size || !Number.isSafeInteger(size) || size < 1 || size > maxBytes) throw unavailable()
    const bytes = new Uint8Array(size)
    let offset = 0
    for await (const part of body) {
      check(call)
      if (!(part instanceof Uint8Array) || part.byteLength > size - offset) throw unavailable()
      bytes.set(part, offset)
      offset += part.byteLength
    }
    if (offset !== size) throw unavailable()
    return bytes
  } finally {
    call.abortSignal.removeEventListener('abort', stop)
    body.destroy()
  }
}

export function createPhotoAwsClient(options: AwsPhotoClientOptions): PhotoClient {
  const { region, roleArn, bucket, stsRequestHandler, s3RequestHandler, stsCredentials } = options
  const actions = new Set(options.allowedActions ?? ['GetObject', 'PutObject', 'DeleteObject'])
  const account = /^arn:aws:iam::([0-9]{12}):role\/[A-Za-z0-9+=,.@_-]{1,64}$/.exec(roleArn)?.[1]
  if (!account || !/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/.test(region) ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw unavailable()
  const config = { region, maxAttempts: 1, ignoreConfiguredEndpointUrls: true }
  const sts = new STSClient({ ...config, requestHandler: stsRequestHandler, credentials: stsCredentials })

  return {
    capabilities: { singleAttemptPut: true, conditionalDelete: true },
    async assumeRole(input, call) {
      check(call)
      const { deadline, abortSignal } = call
      if (deadline - Date.now() > 60_000 || input.RoleArn !== roleArn ||
          !/^[A-Za-z0-9+=,.@_-]{2,64}$/.test(input.RoleSessionName) || input.Tags.length !== 3) throw unavailable()
      const tags = new Map(input.Tags.map(tag => [tag.Key, tag.Value]))
      const profileId = tags.get('hgProfileId')
      const photoId = tags.get('hgPhotoId')
      const action = tags.get('hgAction')
      if (!profileId || !uuid.test(profileId) || !photoId || !uuid.test(photoId) ||
          (action !== 'GetObject' && action !== 'PutObject' && action !== 'DeleteObject') ||
          !actions.has(action)) throw unavailable()
      const key = 'progress/v1/' + profileId + '/' + photoId
      const command = new AssumeRoleCommand({
        RoleArn: roleArn, RoleSessionName: input.RoleSessionName, DurationSeconds: 900,
        Tags: [{ Key: 'hgProfileId', Value: profileId }, { Key: 'hgPhotoId', Value: photoId }, { Key: 'hgAction', Value: action }],
        Policy: JSON.stringify({
          Version: '2012-10-17',
          Statement: [{
            Effect: 'Allow', Action: 's3:' + action, Resource: 'arn:aws:s3:::' + bucket + '/' + key,
            Condition: {
              DateLessThan: { 'aws:CurrentTime': new Date(deadline).toISOString() },
              Bool: { 'aws:SecureTransport': 'true' },
              StringEquals: { 's3:authType': 'REST-HEADER', 's3:ResourceAccount': account },
            },
          }],
        }),
      })
      const { Credentials } = await until({ deadline, abortSignal }, async bounded => {
        guardHttp(command, bounded)
        return sts.send(command, { abortSignal: bounded.abortSignal })
      })
      if (!Credentials?.AccessKeyId || !Credentials.SecretAccessKey || !Credentials.SessionToken ||
          !(Credentials.Expiration instanceof Date) || !Number.isFinite(Credentials.Expiration.getTime()) ||
          Credentials.Expiration.getTime() < deadline) throw unavailable()
      const credentials = {
        accessKeyId: Credentials.AccessKeyId, secretAccessKey: Credentials.SecretAccessKey,
        sessionToken: Credentials.SessionToken, expiration: Credentials.Expiration,
      }
      const destination = { Bucket: bucket, Key: key, ExpectedBucketOwner: account }
      let used = false

      function perform<T>(operation: Action, target: Destination, operationCall: Call,
        run: (s3: S3Client, bounded: Call) => Promise<T>) {
        if (used || operation !== action || target.Key !== key || target.Bucket !== bucket ||
            target.ExpectedBucketOwner !== account || !Number.isSafeInteger(operationCall.deadline)) throw unavailable()
        used = true
        const limit = {
          deadline: Math.min(deadline, operationCall.deadline),
          abortSignal: AbortSignal.any([abortSignal, operationCall.abortSignal]),
        }
        return until(limit, async bounded => {
          const s3 = new S3Client({
            ...config, credentials, followRegionRedirects: false, requestHandler: s3RequestHandler,
          })
          try {
            return await run(s3, bounded)
          } finally {
            s3.destroy()
          }
        })
      }

      return {
        async putObject(input, call) {
          if (input.IfNoneMatch !== '*' || input.ServerSideEncryption !== 'AES256' ||
              input.CacheControl !== 'private, no-store' ||
              (input.ContentType !== 'image/jpeg' && input.ContentType !== 'image/png') ||
              !(input.Body instanceof Uint8Array) || input.Body.byteLength !== input.ContentLength ||
              input.ContentLength < 1 || input.ContentLength > maxBytes) throw unavailable()
          const put = new PutObjectCommand({
            ...destination, Body: Buffer.from(input.Body), ContentLength: input.ContentLength,
            ContentType: input.ContentType, IfNoneMatch: '*', ServerSideEncryption: 'AES256', CacheControl: 'private, no-store',
          })
          return perform('PutObject', input, call, (s3, bounded) => {
            guardHttp(put, bounded)
            return s3.send(put, { abortSignal: bounded.abortSignal })
          })
        },
        async getObject(input, call) {
          return perform('GetObject', input, call, async (s3, bounded) => {
            const get = new GetObjectCommand(destination)
            guardHttp(get, bounded)
            const response = await s3.send(get, { abortSignal: bounded.abortSignal })
            const { $metadata, ContentType, ContentLength, ServerSideEncryption } = response
            const Body = await collect(response, bounded)
            return { $metadata, ContentType, ContentLength, ServerSideEncryption, Body }
          })
        },
        async deleteObject(input, call) {
          if (input.IfMatch !== undefined && input.IfMatch !== '*') throw unavailable()
          return perform('DeleteObject', input, call, (s3, bounded) => {
            const remove = new DeleteObjectCommand({ ...destination, IfMatch: input.IfMatch })
            guardHttp(remove, bounded)
            return s3.send(remove, { abortSignal: bounded.abortSignal })
          })
        },
      }
    },
  }
}
