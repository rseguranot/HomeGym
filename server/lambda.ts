import { createApi, createAndroidDownloadApi } from './api'
import { createAndroidRelease } from './android-release'
import { execute } from './accounts'
import { dynamoStore } from './store'
import { accountVerifier, googleIdentity } from './identity'

const { USER_POOL_ID, CLIENT_ID, APP_ORIGIN, OWNER_SUB, TABLE_NAME, ALLOW_TEENS, ALLOW_CROSS_ACCOUNT_RECOVERY } = process.env
if (!USER_POOL_ID || !CLIENT_ID || !TABLE_NAME || !OWNER_SUB || !APP_ORIGIN)
  throw new Error('Falta configurar el entorno.')
const verifier = accountVerifier(USER_POOL_ID, CLIENT_ID)
const settings = {
  origin: APP_ORIGIN,
  ownerSub: OWNER_SUB,
  allowTeens: ALLOW_TEENS === 'true',
  store: dynamoStore(TABLE_NAME),
  authenticate: async (token: string) => googleIdentity(await verifier.verify(token)),
}
const release = createAndroidRelease(process.env)
const api = createApi({
  ...settings, execute, allowCrossAccountRecovery: ALLOW_CROSS_ACCOUNT_RECOVERY === 'true',
  androidDownloadAvailable: release?.available,
})
const androidDownload = createAndroidDownloadApi(settings, release)
interface Event {
  rawPath?: string
  requestContext: { http: { method: string } }
  headers: Record<string, string | undefined>
  body?: string
  isBase64Encoded?: boolean
}
export function handler(event: Event) {
  const body = event.body ?? ''
  const route = event.rawPath === '/account/android-download' ? androidDownload : api
  return route({
    method: event.requestContext.http.method,
    headers: event.headers,
    body: event.isBase64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body,
  })
}
