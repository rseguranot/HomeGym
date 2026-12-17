import { Readable } from 'node:stream'
import type { S3Client } from '@aws-sdk/client-s3'
import { describe, expect, it, vi } from 'vitest'
import { createPhotoAwsClient } from '../../server/photos/aws-client'

type Handler = S3Client['config']['requestHandler']
type Request = Parameters<Handler['handle']>[0]
type Action = 'PutObject' | 'GetObject' | 'DeleteObject'
const bucket = 'homegym-photo-fixtures'
const owner = '123456789012'
const roleArn = 'arn:aws:iam::' + owner + ':role/HomeGymPhotos'
const profile = '12345678-1234-4234-8234-123456789abc'
const photo = '87654321-4321-4321-8321-cba987654321'
const key = 'progress/v1/' + profile + '/' + photo
const target = { Bucket: bucket, Key: key, ExpectedBucketOwner: owner }
const put = {
  ...target, Body: Uint8Array.of(1, 2, 3), ContentLength: 3, ContentType: 'image/png',
  IfNoneMatch: '*', ServerSideEncryption: 'AES256', CacheControl: 'private, no-store',
} as const

function scope(action: Action) {
  return {
    RoleArn: roleArn, RoleSessionName: 'fixture',
    Tags: [{ Key: 'hgProfileId', Value: profile }, { Key: 'hgPhotoId', Value: photo }, { Key: 'hgAction', Value: action }],
  }
}

function response(statusCode: number, headers: Record<string, string> = {}, body?: Readable) {
  return { response: { statusCode, headers, body } }
}

function setup(s3Implementation: Handler['handle'], allowedActions?: Action[]) {
  const controller = new AbortController()
  const call = { deadline: Date.now() + 5000, abortSignal: controller.signal }
  const expires = new Date(call.deadline + 895_000).toISOString()
  const sts = vi.fn<Handler['handle']>(async () => response(200, { 'content-type': 'text/xml' }, Readable.from([Buffer.from(
    '<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleResult><Credentials>' +
    '<AccessKeyId>fixture-session</AccessKeyId><SecretAccessKey>fixture-secret</SecretAccessKey>' +
    '<SessionToken>fixture-token</SessionToken><Expiration>' + expires + '</Expiration>' +
    '</Credentials></AssumeRoleResult></AssumeRoleResponse>',
  )])))
  const s3 = vi.fn<Handler['handle']>(s3Implementation)
  const client = createPhotoAwsClient({
    region: 'us-east-1', bucket, roleArn, allowedActions,
    stsCredentials: { accessKeyId: 'fixture-sts', secretAccessKey: 'fixture-secret' },
    stsRequestHandler: { handle: sts, destroy() {} },
    s3RequestHandler: { handle: s3, destroy() {} },
  })
  return { client, call, controller, sts, s3 }
}

const noRequests: Handler['handle'] = async () => { throw new Error('Solicitud inesperada') }

function query(request: Request) {
  return new URLSearchParams(typeof request.body === 'string' ? request.body : Buffer.from(request.body).toString('utf8'))
}

describe('Cliente AWS de fotos de progreso', () => {
  it('pide a STS solo el objeto, acción y plazo, y firma las cabeceras del PUT', async () => {
    const { client, call, sts, s3 } = setup(async () => response(200, {
      etag: '"fixture"', 'x-amz-server-side-encryption': 'AES256',
    }))
    const session = await client.assumeRole(scope('PutObject'), call)
    const [request, opts] = sts.mock.calls[0]
    const params = query(request)
    expect(request.hostname).toBe('sts.us-east-1.amazonaws.com')
    expect(request.protocol).toBe('https:')
    expect(opts).toMatchObject({ abortSignal: expect.any(AbortSignal) })
    expect(Object.fromEntries(params)).toMatchObject({
      Action: 'AssumeRole', RoleArn: roleArn, RoleSessionName: 'fixture', DurationSeconds: '900',
      'Tags.member.1.Key': 'hgProfileId', 'Tags.member.1.Value': profile,
      'Tags.member.2.Key': 'hgPhotoId', 'Tags.member.2.Value': photo,
      'Tags.member.3.Key': 'hgAction', 'Tags.member.3.Value': 'PutObject',
    })
    expect(JSON.parse(params.get('Policy')!)).toEqual({
      Version: '2012-10-17',
      Statement: [{
        Effect: 'Allow', Action: 's3:PutObject', Resource: 'arn:aws:s3:::' + bucket + '/' + key,
        Condition: {
          DateLessThan: { 'aws:CurrentTime': new Date(call.deadline).toISOString() },
          Bool: { 'aws:SecureTransport': 'true' },
          StringEquals: { 's3:authType': 'REST-HEADER', 's3:ResourceAccount': owner },
        },
      }],
    })
    const result = await session.putObject(put, call)
    expect(result).toMatchObject({ $metadata: { httpStatusCode: 200 }, ETag: '"fixture"', ServerSideEncryption: 'AES256' })
    const [upload, uploadOptions] = s3.mock.calls[0]
    expect(upload).toMatchObject({
      method: 'PUT', path: '/' + key, hostname: bucket + '.s3.us-east-1.amazonaws.com',
      headers: {
        authorization: expect.stringMatching(/SignedHeaders=.*if-none-match/),
        'if-none-match': '*', 'x-amz-expected-bucket-owner': owner,
        'x-amz-security-token': 'fixture-token', 'x-amz-server-side-encryption': 'AES256',
        'cache-control': 'private, no-store',
      },
    })
    expect(uploadOptions).toMatchObject({ abortSignal: expect.any(AbortSignal) })
    expect(upload.query).not.toHaveProperty('X-Amz-Signature')
    await expect(session.putObject(put, call)).rejects.toMatchObject({ status: 503 })
    expect(s3).toHaveBeenCalledOnce()
  })

  it('envía un solo PUT cuando S3 responde SlowDown y rechaza desviar sesión, objeto o acción', async () => {
    const { client, call, s3 } = setup(async () => response(503, { 'content-type': 'application/xml' },
      Readable.from(['<Error><Code>SlowDown</Code><Message>Fixture</Message></Error>'].map(value => Buffer.from(value)))))
    const session = await client.assumeRole(scope('PutObject'), call)
    await expect(session.getObject(target, call)).rejects.toMatchObject({ status: 503 })
    await expect(session.putObject({ ...put, Key: key + '/otro' }, call)).rejects.toMatchObject({ status: 503 })
    expect(s3).not.toHaveBeenCalled()
    await expect(session.putObject(put, call)).rejects.toMatchObject({ name: 'SlowDown', $metadata: { httpStatusCode: 503 } })
    expect(s3).toHaveBeenCalledOnce()
  })

  it('mantiene el If-Match firmado y el código devuelto por un borrado condicional', async () => {
    const { client, call, s3 } = setup(async () => response(412, { 'content-type': 'application/xml' },
      Readable.from([Buffer.from('<Error><Code>PreconditionFailed</Code><Message>Fixture</Message></Error>')])), ['DeleteObject'])
    const session = await client.assumeRole(scope('DeleteObject'), call)
    await expect(session.deleteObject({ ...target, IfMatch: '*' }, call))
      .rejects.toMatchObject({ name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } })
    expect(s3.mock.calls[0][0]).toMatchObject({
      method: 'DELETE', headers: { 'if-match': '*', authorization: expect.stringMatching(/SignedHeaders=.*if-match/) },
    })
  })

  it('rechaza etiquetas extra, vencimiento y acciones deshabilitadas antes de STS', async () => {
    const { client, call, sts } = setup(noRequests, ['DeleteObject'])
    await expect(client.assumeRole(scope('PutObject'), call)).rejects.toMatchObject({ status: 503 })
    const input = scope('DeleteObject')
    await expect(client.assumeRole({ ...input, Tags: [...input.Tags, input.Tags[0]] }, call)).rejects.toMatchObject({ status: 503 })
    await expect(client.assumeRole(input, { ...call, deadline: Date.now() })).rejects.toMatchObject({ status: 503 })
    expect(sts).not.toHaveBeenCalled()
  })

  it.each([3, 2])('cierra el stream tras leerlo o detectar una longitud incorrecta, %i bytes declarados', async size => {
    const body = Readable.from([Buffer.from([1, 2, 3])])
    const { client, call } = setup(async () => response(200, {
      'content-length': String(size), 'content-type': 'image/jpeg', 'x-amz-server-side-encryption': 'AES256',
    }, body))
    const session = await client.assumeRole(scope('GetObject'), call)
    const read = session.getObject(target, call)
    if (size === 3) await expect(read).resolves.toMatchObject({ Body: Uint8Array.of(1, 2, 3) })
    else await expect(read).rejects.toMatchObject({ status: 503 })
    expect(body.destroyed).toBe(true)
  })

  it('aborta un GET pendiente, cierra el stream y no reusa una sesión cancelada', async () => {
    let startReading!: () => void
    const reading = new Promise<void>(resolve => { startReading = resolve })
    const body = new Readable({ read() { startReading() } })
    const { client, call, controller, s3 } = setup(async () =>
      response(200, { 'content-length': '3', 'content-type': 'image/jpeg' }, body))
    const session = await client.assumeRole(scope('GetObject'), call)
    const failure = expect(session.getObject(target, call)).rejects.toBeInstanceOf(Error)
    await reading
    controller.abort()
    await failure
    expect(body.destroyed).toBe(true)
    expect(s3.mock.calls[0][1]).toHaveProperty('abortSignal.aborted', true)
    await expect(session.getObject(target, call)).rejects.toMatchObject({ status: 503 })
    expect(s3).toHaveBeenCalledOnce()
  })
})
