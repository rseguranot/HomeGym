import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPhotoLambda } from '../../server/photo-lambda'

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  verifier: vi.fn(),
  store: vi.fn(),
  aws: vi.fn(),
  transport: vi.fn(),
  photos: vi.fn(),
  list: vi.fn(),
  normalize: vi.fn(),
}))

vi.mock('../../server/identity', async importOriginal => ({
  ...await importOriginal<typeof import('../../server/identity')>(), accountVerifier: mocks.verifier,
}))
vi.mock('../../server/store', () => ({ dynamoStore: mocks.store }))
vi.mock('../../server/photos/aws-client', () => ({ createPhotoAwsClient: mocks.aws }))
vi.mock('../../server/photos/transport', () => ({ createPhotoTransport: mocks.transport }))
vi.mock('../../server/photos', () => ({ progressPhotos: mocks.photos }))
vi.mock('../../server/photos/normalize', () => ({ normalizeProgressPhoto: mocks.normalize }))

const origin = 'https://piloto.example.test'
const path = '/account/progress-photos'
const routeKey = 'POST ' + path
const account = 'da84e2a5-de83-4b07-928c-47673f016a92'
const env = {
  PROGRESS_PHOTOS_API: 'enabled',
  PROGRESS_PHOTOS_BUCKET: 'homegym-photo-fixtures',
  PROGRESS_PHOTOS_ROLE_ARN: 'arn:aws:iam::123456789012:role/HomeGymPhotos',
  APP_ORIGIN: origin,
  OWNER_SUB: account,
  TABLE_NAME: 'HomeGymFixture',
  AWS_REGION: 'us-east-1',
  USER_POOL_ID: 'us-east-1_Fixture',
  CLIENT_ID: 'fixture-client',
}
const claims = {
  sub: account,
  email: 'ANA@example.test',
  email_verified: true,
  name: 'Ana',
  identities: [{ providerName: 'Google', providerType: 'Google' }],
}

function event(overrides: Record<string, unknown> = {}) {
  return {
    version: '2.0',
    routeKey,
    rawPath: path,
    rawQueryString: '',
    headers: { origin, 'content-type': 'application/json', authorization: 'Bearer fixture-token' },
    requestContext: { routeKey, http: { method: 'POST', path } },
    body: JSON.stringify({ type: 'list' }),
    isBase64Encoded: false,
    ...overrides,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.verify.mockResolvedValue(claims)
  mocks.verifier.mockReturnValue({ verify: mocks.verify })
  mocks.photos.mockReturnValue({ list: mocks.list })
  mocks.list.mockResolvedValue([])
})

describe('Lambda privada de fotos de progreso', () => {
  it.each([undefined, 'disabled', 'true'])('permanece apagada para la bandera %s', async flag => {
    const handler = createPhotoLambda({ ...env, PROGRESS_PHOTOS_API: flag })
    expect(await handler(event())).toMatchObject({ statusCode: 503, headers: { 'cache-control': 'no-store, private' } })
    for (const dependency of [mocks.verifier, mocks.store, mocks.aws, mocks.photos, mocks.normalize]) {
      expect(dependency).not.toHaveBeenCalled()
    }
  })

  it('mantiene errores de configuración fuera de la respuesta', async () => {
    const handler = createPhotoLambda({ ...env, TABLE_NAME: undefined, APP_ORIGIN: 'private-fixture' })
    const response = await handler(event())
    expect(response.statusCode).toBe(503)
    expect(JSON.parse(response.body)).toEqual({ error: 'La API de fotos de progreso no está disponible.' })
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it.each([
    [null, 400],
    [event({ version: '1.0' }), 400],
    [event({ rawPath: '/account/progress-photos/' }), 404],
    [event({ requestContext: { routeKey, http: { method: 'POST', path: '/account' } } }), 404],
    [event({ requestContext: { routeKey, http: { method: 'GET', path } } }), 405],
    [event({ routeKey: '$default' }), 400],
    [event({ requestContext: { routeKey: '$default', http: { method: 'POST', path } } }), 400],
    [event({ headers: { Origin: origin } }), 400],
    [event({ headers: { origin: [origin] } }), 400],
    [event({ headers: { origin: origin + '\r\notro: valor' } }), 400],
    [event({ rawQueryString: 'type=list' }), 400],
    [event({ body: { type: 'list' } }), 400],
    [event({ isBase64Encoded: 'true' }), 400],
  ])('deniega una envoltura irregular antes de configurar la API, caso %#', async (payload, statusCode) => {
    expect(await createPhotoLambda(env)(payload)).toMatchObject({ statusCode })
    expect(mocks.verifier).not.toHaveBeenCalled()
    expect(mocks.aws).not.toHaveBeenCalled()
  })

  it.each([
    ['Zg', 400], ['Zh==', 400], ['Zg==\n', 400], ['_w==', 400],
    [Buffer.from([0xff, 0xfe]).toString('base64'), 400],
    ['A'.repeat(4 * Math.ceil((4 * Math.ceil((2 * 1024 * 1024) / 3) + 1024) / 3) + 4), 413],
  ])('rechaza codificación Base64 o UTF-8 inválida antes de configurar, caso %#', async (body, statusCode) => {
    const response = await createPhotoLambda(env)(event({ body, isBase64Encoded: true }))
    expect(response.statusCode).toBe(statusCode)
    expect(mocks.verifier).not.toHaveBeenCalled()
  })

  it('acepta JSON textual y Base64 canónico, y reutiliza la configuración entre invocaciones', async () => {
    const handler = createPhotoLambda(env)
    const plain = event()
    const encoded = event({ body: Buffer.from(plain.body).toString('base64'), isBase64Encoded: true })
    for (const payload of [plain, encoded]) {
      const result = await handler(payload)
      expect(result).toMatchObject({ statusCode: 200, headers: { 'cache-control': 'no-store, private' }, body: '[]' })
    }
    expect(mocks.store).toHaveBeenCalledExactlyOnceWith(env.TABLE_NAME)
    expect(mocks.verifier).toHaveBeenCalledExactlyOnceWith(env.USER_POOL_ID, env.CLIENT_ID)
    expect(mocks.aws).toHaveBeenCalledExactlyOnceWith({
      region: env.AWS_REGION, bucket: env.PROGRESS_PHOTOS_BUCKET, roleArn: env.PROGRESS_PHOTOS_ROLE_ARN,
      allowedActions: ['GetObject', 'PutObject'],
    })
    expect(mocks.transport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ timeoutMs: 15_000 }))
    expect(mocks.photos).toHaveBeenCalledExactlyOnceWith(undefined, undefined, Date.now, { cleanup: 'deferred' })
    expect(mocks.list).toHaveBeenCalledTimes(2)
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({
      ownerSub: account, allowTeens: false, identity: { sub: account, email: 'ana@example.test', name: 'Ana' },
    }))
  })

  it('conserva los controles de origen, tipo de cuerpo y sesión federada del servidor', async () => {
    const handler = createPhotoLambda(env)
    expect(await handler(event({ headers: { ...event().headers, origin: 'https://demo.example.test' } })))
      .toMatchObject({ statusCode: 403 })
    expect(await handler(event({ headers: { ...event().headers, 'content-type': 'text/plain' } })))
      .toMatchObject({ statusCode: 415 })
    expect(await handler(event({ headers: { ...event().headers, authorization: 'Bearer fixture-a,Bearer fixture-b' } })))
      .toMatchObject({ statusCode: 401 })
    expect(mocks.verify).not.toHaveBeenCalled()
    mocks.verify.mockResolvedValue({ ...claims, email_verified: false })
    expect(await handler(event())).toMatchObject({ statusCode: 401 })
    mocks.verify.mockResolvedValue({ ...claims, identities: [{ providerName: 'Otro', providerType: 'Otro' }] })
    expect(await handler(event())).toMatchObject({ statusCode: 401 })
    expect(mocks.list).not.toHaveBeenCalled()
  })
})
