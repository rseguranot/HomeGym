import { generateKeyPairSync, sign } from 'node:crypto'
import { expect, it } from 'vitest'
import { accountVerifier, googleIdentity } from '../../server/identity'
import { createApi } from '../../server/api'
import { execute } from '../../server/accounts'
import { memoryStore } from '../../server/store'

// Par efímero del proveedor ficticio. La clave privada nunca se serializa.
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const pool = 'us-east-1_HomeGym'
const aud = 'publicfixtureclient'
const verifier = accountVerifier(pool, aud)
const key = publicKey.export({ format: 'jwk' })
verifier.cacheJwks({
  keys: [{ kty: 'RSA', kid: 'test', alg: 'RS256', use: 'sig', n: key.n!, e: key.e! }],
})
const base = 'https://app.example.test'
const send = createApi({
  origin: base, ownerSub: 'fixture-owner', allowTeens: false, store: memoryStore(), execute,
  authenticate: async raw => googleIdentity(await verifier.verify(raw)),
})
function encode(data: object) {
  return Buffer.from(JSON.stringify(data)).toString('base64url')
}
function request(changes: object, wrongKey = false) {
  const claims = {
    sub: 'f05f58d2-668e-4d3f-94eb-c87f9954d695', aud,
    iss: 'https://cognito-idp.us-east-1.amazonaws.com/' + pool,
    email: 'ana@example.test', email_verified: true, token_use: 'id',
    identities: [{ providerName: 'Google', providerType: 'Google' }],
    exp: Math.floor(Date.now() / 1000) + 180,
    ...changes,
  }
  const body = encode({ alg: 'RS256', kid: 'test' }) + '.' + encode(claims)
  const signature = sign('RSA-SHA256', Buffer.from(body), privateKey)
  if (wrongKey) signature[0] ^= 1
  return send({
    method: 'POST', body: JSON.stringify({ type: 'view' }),
    headers: {
      origin: base, 'content-type': 'application/json',
      authorization: 'Bearer ' + body + '.' + signature.toString('base64url'),
    },
  })
}
it('una firma válida permite consultar el estado sin crear una familia', async () => {
  const response = await request({})
  expect(response.statusCode).toBe(200)
  expect(JSON.parse(response.body).view.status).toBe('invitedOnly')
})
it('una firma inválida se rechaza antes de consultar datos', async () => {
  expect((await request({}, true)).statusCode).toBe(401)
})
it.each([
  { aud: 'otra-app' }, { iss: 'https://otro.example.test' }, { token_use: 'access', client_id: aud },
  { exp: 1 }, { email_verified: false }, { identities: [] },
])('rechaza identidad incompatible %o', async changes => {
  const response = await request(changes)
  expect(response.statusCode).toBe(401)
  expect(response.body).not.toContain('ana@example.test')
})
