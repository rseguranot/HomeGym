import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { execute } from '../../server/accounts'
import { createAndroidRelease } from '../../server/android-release'
import { createApi } from '../../server/api'
import type { Store } from '../../server/port'
import { memoryStore } from '../../server/store'
import type { AccountCommand } from '../../src/contracts/accounts'

const owner = { sub: 'eva', name: 'Eva', email: 'eva@example.test' }
const teen = { sub: 'isa', name: 'Isa', email: 'isa@example.test' }
const now = Date.UTC(2026, 11, 14, 15)
const operator = { identity: owner, ownerSub: owner.sub, allowTeens: false, now }
const config = {
  ANDROID_APK_BUCKET: 'homegym-private-apk-test',
  ANDROID_APK_KEY: 'releases/HomeGym-0.14.0.apk',
  ANDROID_APK_VERSION_ID: 'sample_9+/=',
  ANDROID_APK_VERSION: '0.14.0',
  ANDROID_APK_VERSION_CODE: '14',
  ANDROID_APK_SHA256: 'AB'.repeat(32),
  ANDROID_APK_FAMILIES: '["da84e2a5-de83-4b07-928c-47673f016a92"]',
}
const https = 'https://homegym-private-apk-test.s3.us-east-1.amazonaws.com/fixture.apk?' +
  'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=' + 'a'.repeat(64)

afterEach(() => vi.restoreAllMocks())

async function setup() {
  const store = memoryStore()
  const send = (cmd: AccountCommand, access = operator) => store.run(tx => execute(tx, access, cmd))
  const { view } = await send({ type: 'createFamily', name: 'Caobas', household: 'Casa' })
  const env = { ...config, ANDROID_APK_FAMILIES: JSON.stringify([view.family!.id]) }
  return { store, env, send }
}

describe('Emisión de descarga de Android', () => {
  it('mantiene la descarga apagada cuando las siete variables están ausentes', () => {
    expect(createAndroidRelease({ AWS_REGION: 'us-east-1' })).toBeUndefined()
  })

  it('anuncia la descarga solo a un titular habilitado sin firmar durante las consultas de cuenta', async () => {
    const { store, env, send } = await setup()
    const identity = { sub: 'mar', name: 'Mar', email: 'mar@example.test' }
    const access = { ...operator, identity }
    const invite = await send({ type: 'invite', role: 'member', email: identity.email })
    const sign = vi.fn(async () => https)
    const origin = 'https://app.example.test'
    const settings = { store, origin, ownerSub: owner.sub, allowTeens: false, execute, authenticate: async () => identity }
    const release = createAndroidRelease(env, sign)!
    const excluded = createAndroidRelease(config, sign)!
    function read(available?: typeof release.available) {
      return createApi({ ...settings, androidDownloadAvailable: available })({
        method: 'POST', headers: { origin, 'content-type': 'application/json', authorization: 'Bearer ficticio' },
        body: JSON.stringify({ type: 'view' }),
      })
    }
    const view = async (available?: typeof release.available) => {
      const response = await read(available)
      expect(response.statusCode).toBe(200)
      return JSON.parse(response.body).view
    }

    const pending = await view(release.available)
    expect(pending).toMatchObject({ status: 'invitedOnly' })
    expect(pending).not.toHaveProperty('androidDownloadAvailable')
    await send({ type: 'acceptInvite', age: 31, token: invite.invitationToken! }, access)
    const withoutRelease = await view()
    expect(withoutRelease).not.toHaveProperty('androidDownloadAvailable')
    expect(await view(excluded.available)).not.toHaveProperty('androidDownloadAvailable')
    expect(await view(release.available)).toEqual({ ...withoutRelease, androidDownloadAvailable: true })
    await send({ type: 'leave', confirm: true }, access)
    expect(await view(release.available)).not.toHaveProperty('androidDownloadAvailable')
    expect(sign).not.toHaveBeenCalled()
  })

  it.each(Object.keys(config))('rechaza la configuración parcial sin %s', name => {
    expect(() => createAndroidRelease({ ...config, [name]: undefined })).toThrow(name)
  })

  it.each([
    ['ANDROID_APK_BUCKET', 'defecto parte privada'],
    ['ANDROID_APK_KEY', 'releases/../otra.apk'],
    ['ANDROID_APK_KEY', 'releases/archivo.zip'],
    ['ANDROID_APK_VERSION_ID', 'null'],
    ['ANDROID_APK_VERSION_ID', 'sample?token'],
    ['ANDROID_APK_VERSION', '0.14'],
    ['ANDROID_APK_VERSION', '0.014.0'],
    ['ANDROID_APK_VERSION_CODE', '9007199254740992'],
    ['ANDROID_APK_VERSION_CODE', '0'],
    ['ANDROID_APK_SHA256', 'defecto parte privada'],
    ['ANDROID_APK_FAMILIES', '{xx'],
    ['ANDROID_APK_FAMILIES', '[]'],
    ['ANDROID_APK_FAMILIES', '["otra"]'],
    ['ANDROID_APK_FAMILIES', '[\"da84e2a5-de83-4b07-928c-47673f016a92\",\"da84e2a5-de83-4b07-928c-47673f016a92\"]'],
  ])('rechaza un valor inválido de %s con un mensaje fijo', (name, value) => {
    expect(() => createAndroidRelease({ ...config, [name]: value }))
      .toThrow(new Error('Configuración inválida para ' + name + '.'))
  })

  it('firma el objeto y la versión exactos después de terminar la transacción', async () => {
    const { store, env } = await setup()
    vi.spyOn(Date, 'now').mockReturnValue(now + 1876)
    let confirmed = false
    const tracked: Store = {
      async run(operation) {
        const result = await store.run(operation)
        confirmed = true
        return result
      },
    }
    const signer: NonNullable<Parameters<typeof createAndroidRelease>[1]> = async (command, options) => {
      expect(confirmed).toBe(true)
      expect(command).toBeInstanceOf(GetObjectCommand)
      expect(command.input).toEqual({
        Bucket: env.ANDROID_APK_BUCKET, Key: env.ANDROID_APK_KEY, VersionId: env.ANDROID_APK_VERSION_ID,
        ResponseContentDisposition: 'attachment; filename="HomeGym-0.14.0.apk"',
        ResponseContentType: 'application/vnd.android.package-archive',
        ResponseCacheControl: 'private, no-store',
      })
      expect(options).toEqual({ expiresIn: 120, signingDate: new Date(now + 1000) })
      return https
    }
    await expect(createAndroidRelease(env, signer)!(tracked, operator)).resolves.toEqual({
      url: https, version: '0.14.0', versionCode: 14, sha256: 'ab'.repeat(32), expiresAt: now + 121_000,
    })
  })

  it('comprueba localmente que el SDK firme la versión y las cabeceras de respuesta', async () => {
    const { store, env } = await setup()
    const client = new S3Client({
      region: 'us-east-1', ignoreConfiguredEndpointUrls: true,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    })
    try {
      const release = createAndroidRelease(env, (command, options) => getSignedUrl(client, command, options))!
      const { url } = await release(store, operator)
      const target = new URL(url)
      const query = target.searchParams
      expect(target.protocol).toBe('https:')
      expect(target.pathname).toBe('/' + env.ANDROID_APK_KEY)
      expect(query.get('versionId')).toBe(env.ANDROID_APK_VERSION_ID)
      expect(query.get('X-Amz-Expires')).toBe('120')
      expect(query.has('X-Amz-Signature')).toBe(true)
      expect(query.get('response-content-disposition')).toBe('attachment; filename="HomeGym-0.14.0.apk"')
      expect(query.get('response-content-type')).toBe('application/vnd.android.package-archive')
      expect(query.get('response-cache-control')).toBe('private, no-store')
    } finally {
      client.destroy()
    }
  })

  it('evita llamar al firmante si la familia, la cuenta o la edad ya no están habilitadas', async () => {
    const { store, env, send } = await setup()
    const sign = vi.fn(async () => https)
    await expect(createAndroidRelease(config, sign)!(store, operator)).rejects.toMatchObject({ status: 403 })
    const release = createAndroidRelease(env, sign)!
    const teenAccess = { ...operator, identity: teen }
    const invite = await send({ type: 'invite', role: 'member', email: teen.email })
    await expect(release(store, teenAccess)).rejects.toMatchObject({ status: 403 })
    await send({ type: 'acceptInvite', age: 16, token: invite.invitationToken! }, { ...teenAccess, allowTeens: true })
    await expect(release(store, teenAccess)).rejects.toMatchObject({ status: 403 })
    expect(sign).not.toHaveBeenCalled()
    await expect(release(store, { ...teenAccess, allowTeens: true })).resolves.toMatchObject({ versionCode: 14 })
  })

  it('retiene el enlace si el titular sale mientras se prepara la firma', async () => {
    const { store, env, send } = await setup()
    const identity = { sub: 'mar', name: 'Mar', email: 'mar@example.test' }
    const access = { ...operator, identity }
    const invite = await send({ type: 'invite', role: 'member', email: identity.email })
    await send({ type: 'acceptInvite', age: 31, token: invite.invitationToken! }, access)
    const signer = vi.fn(async () => {
      await send({ type: 'leave', confirm: true }, access)
      return https
    })

    await expect(createAndroidRelease(env, signer)!(store, access)).rejects.toMatchObject({ status: 403 })
    expect(signer).toHaveBeenCalledOnce()
  })

  it.each([https.replace('https:', 'http:'), https.replace('https://', 'https://user:pass@'),
    https + '#unexpected', 'https://downloads.example.test/file.apk', 'malformed'])('deniega un destino inválido, caso %#', async url => {
    const { store, env } = await setup()
    const release = createAndroidRelease(env, async () => url)!
    await expect(release(store, operator)).rejects.toMatchObject({ status: 503 })
  })

  it('omite los detalles del SDK cuando el firmante falla', async () => {
    const { store, env } = await setup()
    const release = createAndroidRelease(env, async () => { throw new Error('detalle interno ficticio') })!
    await expect(release(store, operator)).rejects.toMatchObject({
      status: 503, message: 'No pudimos preparar la descarga de Android. Intenta de nuevo.',
    })
  })
})
