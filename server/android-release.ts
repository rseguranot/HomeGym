import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { readAndroidDownload, type AndroidDownload } from '../src/contracts/android-download'
import { authorizeAndroidDownload } from './accounts/android-download'
import { accountKey, validateAge, type Account } from './accounts/model'
import { Denied, type Access, type Store, type Tx } from './port'

export type { AndroidDownload } from '../src/contracts/android-download'

type SignDownload = (command: GetObjectCommand, options: {
  expiresIn: number
  signingDate: Date
}) => Promise<string>
type AndroidReleaseIssuer = ((store: Store, access: Access) => Promise<AndroidDownload>) & {
  available: (tx: Tx, access: Access) => Promise<boolean>
}

const durationSeconds = 120
const familyId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const invalid = (name: string) => new Error('Configuración inválida para ' + name + '.')
const unavailable = () => new Denied('La descarga de Android no está disponible para esta cuenta.')
const signingFailed = () => new Denied('No pudimos preparar la descarga de Android. Intenta de nuevo.', 503)

function families(value: string): ReadonlySet<string> {
  const error = invalid('ANDROID_APK_FAMILIES')
  let ids: unknown
  try {
    ids = JSON.parse(value)
  } catch {
    throw error
  }
  if (!Array.isArray(ids) || !ids.length ||
      !ids.every(id => typeof id === 'string' && familyId.test(id)) ||
      new Set(ids).size !== ids.length) throw error
  return new Set(ids)
}

function s3Signer(): SignDownload {
  const client = new S3Client({ ignoreConfiguredEndpointUrls: true })
  return (command, options) => getSignedUrl(client, command, options)
}

export function createAndroidRelease(
  env: Readonly<Record<string, string | undefined>>,
  sign?: SignDownload,
): AndroidReleaseIssuer | undefined {
  const {
    ANDROID_APK_BUCKET: bucket, ANDROID_APK_KEY: key, ANDROID_APK_VERSION_ID: versionId,
    ANDROID_APK_VERSION: version, ANDROID_APK_VERSION_CODE: code, ANDROID_APK_SHA256: checksum,
    ANDROID_APK_FAMILIES: allowed,
  } = env
  if ([bucket, key, versionId, version, code, checksum, allowed].every(value => value === undefined)) return

  if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
      bucket.includes('..') || /^\d+\.\d+\.\d+\.\d+$/.test(bucket)) throw invalid('ANDROID_APK_BUCKET')
  if (!key || key.length > 1024 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*\.apk$/.test(key) ||
      key.split('/').some(part => !part || part === '.' || part === '..')) throw invalid('ANDROID_APK_KEY')
  if (!versionId || versionId === 'null' || !/^[A-Za-z0-9._~+=/-]{1,1024}$/.test(versionId)) {
    throw invalid('ANDROID_APK_VERSION_ID')
  }
  if (!version || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)) {
    throw invalid('ANDROID_APK_VERSION')
  }
  const versionCode = Number(code)
  if (!code || !/^[1-9]\d*$/.test(code) || !Number.isSafeInteger(versionCode)) {
    throw invalid('ANDROID_APK_VERSION_CODE')
  }
  if (!checksum || !/^[a-f0-9]{64}$/i.test(checksum)) throw invalid('ANDROID_APK_SHA256')
  const sha256 = checksum.toLowerCase()
  const allowedFamilyIds = families(allowed ?? '')
  const signDownload = sign ?? s3Signer()

  async function authorize(tx: Tx, access: Access) {
    const grant = await authorizeAndroidDownload(tx, access, allowedFamilyIds)
    const actor = await tx.get<Account>(accountKey(grant.profileId))
    if (!actor) throw unavailable()
    const age = actor.snapshot.answers.age
    // El propietario designado por el servidor puede tener una familia activa antes del cuestionario.
    if (actor.role !== 'owner' || age !== undefined) validateAge(age ?? 0, actor.role, access.allowTeens)
    return grant
  }

  async function available(tx: Tx, access: Access) {
    try {
      await authorize(tx, access)
      return true
    } catch (error) {
      if (error instanceof Denied) return false
      throw error
    }
  }

  async function issue(store: Store, access: Access) {
    const checkAccess = () => store.run(tx => authorize(tx, access))
    const grant = await checkAccess()

    // SigV4 usa segundos enteros. Medir la vigencia después de confirmar la autorización.
    const signedAt = Math.floor(Date.now() / 1000) * 1000
    let release: AndroidDownload
    try {
      const command = new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        VersionId: versionId,
        ResponseContentDisposition: 'attachment; filename="HomeGym-' + version + '.apk"',
        ResponseContentType: 'application/vnd.android.package-archive',
        ResponseCacheControl: 'private, no-store',
      })
      const url = await signDownload(command, { expiresIn: durationSeconds, signingDate: new Date(signedAt) })
      release = readAndroidDownload({ url, version, versionCode, sha256, expiresAt: signedAt + durationSeconds * 1000 })
    } catch {
      throw signingFailed()
    }
    const current = await checkAccess()
    if (current.profileId !== grant.profileId || current.familyId !== grant.familyId) throw unavailable()
    if (release.expiresAt <= Date.now()) throw signingFailed()
    return release
  }
  return Object.assign(issue, { available })
}
