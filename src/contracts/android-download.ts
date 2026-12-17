export interface AndroidDownload {
  url: string
  version: string
  versionCode: number
  sha256: string
  expiresAt: number
}

export function readAndroidDownload(value: unknown, now = Date.now()): AndroidDownload {
  const invalid = () => new Error('No se pudo verificar el enlace de descarga.')
  if (typeof value !== 'object' || value === null) throw invalid()
  const { url, version, versionCode, sha256, expiresAt } = value as Record<string, unknown>
  if (typeof url !== 'string' || typeof version !== 'string' ||
      !/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(version) ||
      typeof versionCode !== 'number' || !Number.isSafeInteger(versionCode) || versionCode <= 0 ||
      typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256) ||
      typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) ||
      expiresAt <= now || expiresAt - now > 180_000) throw invalid()
  let signed: URL
  try {
    signed = new URL(url)
  } catch {
    throw invalid()
  }
  if (signed.protocol !== 'https:' || signed.port || signed.username || signed.password || signed.hash ||
      !/(^|\.)s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(signed.hostname) ||
      signed.searchParams.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256' ||
      !/^[a-f0-9]{64}$/i.test(signed.searchParams.get('X-Amz-Signature') ?? '')) throw invalid()
  return { url: signed.href, version, versionCode, sha256, expiresAt }
}
