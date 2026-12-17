import { z } from 'zod'
import { headers } from './api'
import { accountVerifier, googleIdentity } from './identity'
import { progressPhotos } from './photos'
import { createProgressPhotoApi } from './photos/api'
import { createPhotoAwsClient } from './photos/aws-client'
import { createPhotoTransport } from './photos/transport'
import { Denied } from './port'
import { dynamoStore } from './store'

const path = '/account/progress-photos'
const routeKey = 'POST ' + path
// El cuerpo JSON lleva una foto de hasta 2 MiB en Base64, más la envoltura.
const maxBodyBytes = 4 * Math.ceil((2 * 1024 * 1024) / 3) + 1024
const maxEncodedBody = 4 * Math.ceil(maxBodyBytes / 3)
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const v2 = z.object({
  version: z.literal('2.0'),
  routeKey: z.string(),
  rawPath: z.string(),
  rawQueryString: z.string(),
  requestContext: z.object({
    routeKey: z.string(),
    http: z.object({ method: z.string(), path: z.string() }),
  }),
  headers: z.record(z.string().regex(/^[a-z0-9!#$%&'*+.^_|~-]+$/), z.string().regex(/^[^\r\n\0]*$/)),
  body: z.string(),
  isBase64Encoded: z.boolean(),
})

function invalid() {
  return new Denied('La solicitud de foto no es válida.', 400)
}

function bodyText(body: string, encoded: boolean) {
  const tooLarge = () => new Denied('La solicitud de foto es demasiado grande.', 413)
  if (!encoded) {
    if (body.length > maxBodyBytes || Buffer.byteLength(body) > maxBodyBytes) throw tooLarge()
    if (/\p{Cs}/u.test(body)) throw invalid()
    return body
  }
  if (body.length > maxEncodedBody) throw tooLarge()
  if (!body.length || body.length % 4) throw invalid()
  const bytes = Buffer.from(body, 'base64')
  if (bytes.toString('base64') !== body) throw invalid()
  if (bytes.byteLength > maxBodyBytes) throw tooLarge()
  try {
    return utf8.decode(bytes)
  } catch {
    throw invalid()
  }
}

type Environment = Readonly<Record<string, string | undefined>>
async function configure(env: Environment) {
  const { USER_POOL_ID, CLIENT_ID, APP_ORIGIN, OWNER_SUB, TABLE_NAME, AWS_REGION,
    PROGRESS_PHOTOS_BUCKET: bucket, PROGRESS_PHOTOS_ROLE_ARN: roleArn } = env
  if (!USER_POOL_ID || !CLIENT_ID || !APP_ORIGIN || !OWNER_SUB || !TABLE_NAME || !AWS_REGION || !bucket || !roleArn) {
    throw new Error('Falta la configuración de la API de fotos de progreso.')
  }
  if (new URL(APP_ORIGIN).origin !== APP_ORIGIN || !APP_ORIGIN.startsWith('https://')) {
    throw new Error('El origen de la API de fotos de progreso debe ser HTTPS.')
  }
  const verifier = accountVerifier(USER_POOL_ID, CLIENT_ID)
  const store = dynamoStore(TABLE_NAME)
  const client = createPhotoAwsClient({ region: AWS_REGION, bucket, roleArn, allowedActions: ['GetObject', 'PutObject'] })
  const transport = createPhotoTransport({ enabled: true, bucket, roleArn, client, timeoutMs: 15_000 })
  const photos = progressPhotos(store, transport, Date.now, { cleanup: 'deferred' })
  // Sharp contiene binarios nativos. Este import solo se resuelve en la función de fotos habilitada.
  const { normalizeProgressPhoto } = await import('./photos/normalize')
  return createProgressPhotoApi({
    store,
    origin: APP_ORIGIN,
    ownerSub: OWNER_SUB,
    allowTeens: false,
    authenticate: async token => googleIdentity(await verifier.verify(token)),
  }, photos, normalizeProgressPhoto)
}

export function createPhotoLambda(env: Environment) {
  let api: ReturnType<typeof configure> | undefined
  return async (event: unknown) => {
    try {
      const parsed = v2.safeParse(event)
      if (!parsed.success) throw invalid()
      const request = parsed.data
      if (request.rawPath !== path || request.requestContext.http.path !== path) {
        throw new Denied('Ruta no disponible.', 404)
      }
      if (request.requestContext.http.method !== 'POST') throw new Denied('Método incorrecto.', 405)
      if (request.routeKey !== routeKey || request.requestContext.routeKey !== routeKey || request.rawQueryString) {
        throw invalid()
      }
      if (env.PROGRESS_PHOTOS_API !== 'enabled') {
        throw new Denied('Las fotos de progreso no están habilitadas.', 503)
      }
      const body = bodyText(request.body, request.isBase64Encoded)
      api ??= configure(env)
      return await (await api)({ method: 'POST', headers: request.headers, body })
    } catch (error) {
      const failure = error instanceof Denied ? error : new Denied('La API de fotos de progreso no está disponible.', 503)
      return { statusCode: failure.status, headers, body: JSON.stringify({ error: failure.message }) }
    }
  }
}

export const handler = createPhotoLambda(process.env)
