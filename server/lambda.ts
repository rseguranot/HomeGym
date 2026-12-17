import { CognitoJwtVerifier } from 'aws-jwt-verify'
import { createApi } from './api'
import { execute } from './accounts'
import { dynamoStore } from './store'
import { googleIdentity } from './identity'

const { USER_POOL_ID, CLIENT_ID, APP_ORIGIN, OWNER_SUB, TABLE_NAME, ALLOW_TEENS } = process.env
if (!USER_POOL_ID || !CLIENT_ID || !TABLE_NAME || !OWNER_SUB || !APP_ORIGIN)
  throw new Error('Falta configurar el entorno.')
const verifier = CognitoJwtVerifier.create({
  userPoolId: USER_POOL_ID,
  tokenUse: 'id',
  clientId: CLIENT_ID,
})
const api = createApi({
  origin: APP_ORIGIN,
  ownerSub: OWNER_SUB,
  allowTeens: ALLOW_TEENS === 'true',
  store: dynamoStore(TABLE_NAME),
  execute,
  authenticate: async (token) => googleIdentity(await verifier.verify(token)),
})
interface Event {
  requestContext: { http: { method: string } }
  headers: Record<string, string | undefined>
  body?: string
  isBase64Encoded?: boolean
}
export function handler(event: Event) {
  const body = event.body ?? ''
  return api({
    method: event.requestContext.http.method,
    headers: event.headers,
    body: event.isBase64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body,
  })
}
