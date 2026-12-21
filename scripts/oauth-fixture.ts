import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { execute } from '../server/accounts'
import { createAndroidRelease } from '../server/android-release'
import { createAndroidDownloadApi, createApi } from '../server/api'
import { accountVerifier, googleIdentity } from '../server/identity'
import { progressPhotos, type PhotoFile } from '../server/photos'
import { createProgressPhotoApi } from '../server/photos/api'
import { normalizeProgressPhoto } from '../server/photos/normalize'
import { memoryStore } from '../server/store'
import type { AccountCommand, AccountResult, Identity } from '../src/contracts/accounts'
import { example } from '../tests/domain/example'

const tokenExpiresInSeconds = 300
const keyId = 'oauth-fixture'

function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

/** Prepara una familia ficticia y una invitación pendiente para Ana. */
export async function createOAuthFixture({ origin, userPoolId, clientId }: {
  origin: string
  userPoolId: string
  clientId: string
}) {
  const identities = {
    owner: { sub: randomUUID(), name: 'Alex', email: 'alex@example.test' },
    invitee: { sub: randomUUID(), name: 'Ana', email: 'ana@example.test' },
    outsider: { sub: randomUUID(), name: 'Juan', email: 'juan@example.test' },
    otherAdmin: { sub: randomUUID(), name: 'Mar', email: 'mar@example.test' },
  } as const satisfies Record<string, Identity>
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const { kty, n, e } = publicKey.export({ format: 'jwk' })
  if (kty !== 'RSA' || !n || !e) throw new Error('No se pudo preparar la clave pública de prueba.')

  const verifier = accountVerifier(userPoolId, clientId)
  verifier.cacheJwks({ keys: [{ kty, n, e, kid: keyId, alg: 'RS256', use: 'sig' }] })
  const settings = {
    origin,
    ownerSub: identities.owner.sub,
    allowTeens: false,
    store: memoryStore(),
    // verifySync solo usa las claves precargadas, incluso si el kid es desconocido.
    authenticate: async (token: string) => googleIdentity(verifier.verifySync(token)),
  }
  const seedApi = createApi({ ...settings, execute })

  function issueIdToken(account: keyof typeof identities) {
    const iat = Math.floor(Date.now() / 1000)
    const claims = {
      ...identities[account],
      aud: clientId,
      iss: 'https://cognito-idp.' + userPoolId.split('_')[0] + '.amazonaws.com/' + userPoolId,
      iat,
      exp: iat + tokenExpiresInSeconds,
      email_verified: true,
      token_use: 'id',
      identities: [{ providerName: 'Google', providerType: 'Google' }],
    }
    const payload = encode({ alg: 'RS256', kid: keyId }) + '.' + encode(claims)
    const signature = sign('RSA-SHA256', Buffer.from(payload), privateKey)
    return payload + '.' + signature.toString('base64url')
  }

  async function seed(command: AccountCommand, account: keyof typeof identities = 'owner'): Promise<AccountResult> {
    const response = await seedApi({
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', authorization: 'Bearer ' + issueIdToken(account) },
      body: JSON.stringify(command),
    })
    if (response.statusCode !== 200) {
      throw new Error('Falló la preparación de OAuth en ' + command.type + ' (' + response.statusCode + ').')
    }
    return JSON.parse(response.body)
  }

  const { view } = await seed({ type: 'createFamily', name: 'Familia de prueba', household: 'Casa de prueba' })
  const familyId = view.family?.id
  const householdId = view.family?.households[0]?.id
  if (!familyId || !householdId) throw new Error('Falta el grupo familiar de prueba.')
  const { invitationToken } = await seed({
    type: 'invite', role: 'member', email: identities.invitee.email, householdId,
  })
  if (!invitationToken) throw new Error('Falta el enlace de invitación de prueba.')

  async function invitePeer() {
    const { invitationToken: token } = await seed({
      type: 'invite', role: 'member', email: identities.outsider.email, householdId,
    })
    if (!token) throw new Error('Falta la invitación del segundo adulto de prueba.')
    return token
  }

  async function inviteOtherAdmin() {
    const { invitationToken: token } = await seed({
      type: 'invite', role: 'admin', email: identities.otherAdmin.email,
    })
    if (!token) throw new Error('Falta la invitación del otro grupo de prueba.')
    return token
  }

  async function createOtherFamily() {
    const { view } = await seed({
      type: 'createFamily', name: 'Palmas de prueba', household: 'Casa de Palmas',
    }, 'otherAdmin')
    await acceptPlan('otherAdmin')
    return view
  }

  async function acceptPlan(account: keyof typeof identities) {
    const current = (await seed({ type: 'view' }, account)).view.snapshot
    if (!current || (account !== 'owner' && !current.answers.age)) {
      throw new Error('El perfil de prueba todavía no aceptó su invitación.')
    }
    const { view } = await seed({
      type: 'planner', revision: current.revision, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: { ...example, age: current.answers.age ?? example.age } },
    }, account)
    if (!view.snapshot?.draft) throw new Error('No se pudo preparar el plan ficticio.')
    await seed({ type: 'planner', revision: view.snapshot.revision, action: { type: 'accept' } }, account)
  }

  const photoObjects = new Map<string, PhotoFile>()
  let photoClockOffset = 0
  let expireNextPhotoReservation = false
  const photos = progressPhotos(settings.store, {
    async put({ key, file }) {
      if (photoObjects.has(key)) throw new Error('La foto de prueba ya existe.')
      photoObjects.set(key, structuredClone(file))
    },
    async get({ key }) {
      const file = photoObjects.get(key)
      if (!file) throw new Error('No existe la foto de prueba.')
      return structuredClone(file)
    },
    async delete({ key }) { photoObjects.delete(key) },
  }, () => Date.now() + photoClockOffset, { cleanup: 'deferred' })
  const dispatchPhoto = createProgressPhotoApi(settings, photos, normalizeProgressPhoto)
  const photoApi: typeof dispatchPhoto = async request => {
    const result = await dispatchPhoto(request)
    if (expireNextPhotoReservation && result.statusCode === 200 && JSON.parse(request.body ?? '{}').type === 'reserve') {
      expireNextPhotoReservation = false
      photoClockOffset += 15 * 60_000
    }
    return result
  }

  const bytes = Buffer.from('Archivo ficticio de HomeGym 0.15.0')
  const version = '0.15.0'
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const androidArtifact = {
    bytes,
    filename: 'HomeGym-0.15.0.apk',
    origin: 'https://homegym-fixture.s3.us-east-1.amazonaws.com',
    path: '/privado/HomeGym-0.15.0-fixture.apk',
    versionId: 'fixture-apk-v15',
  }
  const issueDownload = createAndroidRelease({
    ANDROID_APK_BUCKET: 'homegym-fixture',
    ANDROID_APK_KEY: androidArtifact.path.slice(1),
    ANDROID_APK_VERSION_ID: androidArtifact.versionId,
    ANDROID_APK_VERSION: version,
    ANDROID_APK_VERSION_CODE: '15',
    ANDROID_APK_SHA256: sha256,
    ANDROID_APK_FAMILIES: JSON.stringify([familyId]),
  }, async (command, options) => {
    const client = new S3Client({ region: 'us-east-1', ignoreConfiguredEndpointUrls: true,
      credentials: { accessKeyId: 'FIXTURE', secretAccessKey: 'fixture-not-a-secret' } })
    try {
      return await getSignedUrl(client, command, options)
    } finally {
      client.destroy()
    }
  })
  const downloadApi = createAndroidDownloadApi(settings, issueDownload)
  const api = createApi({ ...settings, execute, androidDownloadAvailable: issueDownload?.available })

  return {
    api, issueIdToken, tokenExpiresInSeconds, identities, invitationToken, familyId, householdId,
    downloadApi, androidArtifact, invitePeer, inviteOtherAdmin, createOtherFamily,
    acceptPlan, photoApi, photoObjectCount: () => photoObjects.size,
    expireNextPhotoReservation: () => { expireNextPhotoReservation = true },
    retryPhotoCleanup: () => photos.retryPending(),
  }
}
