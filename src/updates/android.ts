const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

function isNewer(version: string, installed: string) {
  const current = installed.split('.')
  for (const [index, part] of version.split('.').entries()) {
    const previous = current[index]!
    // Sin ceros iniciales, la longitud permite comparar sin perder precisión.
    if (part !== previous) return part.length === previous.length ? part > previous : part.length > previous.length
  }
  return false
}

function publicHttpsUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !/^https:\/\/[^/?#@\\]+(?:\/|$)/i.test(value) ||
      /[\s\\?#\x00-\x1f\x7f]/.test(value)) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

export type AndroidRelease = { version: string; url: string; sha256: string }
type Observation = { status: 'available'; release: AndroidRelease } | { status: 'absent' } | { status: 'unreachable' }
const absent = { status: 'absent' } as const
const unreachable = { status: 'unreachable' } as const

async function readManifest(source: URL, currentVersion: string, signal: AbortSignal): Promise<Observation> {
  const response = await fetch(source.href, {
    signal,
    redirect: 'manual',
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  })
  if (response.type === 'opaqueredirect' || response.redirected ||
      (response.url && new URL(response.url).origin !== source.origin)) return absent
  if (response.status === 429 || response.status >= 500) return unreachable
  if (!response.ok) return absent

  let data: unknown
  try {
    data = await response.json()
  } catch (error) {
    return error instanceof SyntaxError ? absent : unreachable
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return absent
  const { version, url, sha256 } = data as Record<string, unknown>
  if (typeof version !== 'string' || !versionPattern.test(version) || !isNewer(version, currentVersion)) return absent
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) return absent
  const page = publicHttpsUrl(url)
  // decodeURIComponent rechaza secuencias inválidas que URL puede conservar.
  try {
    if (!page || page.origin !== source.origin || /\.apk\/?$/i.test(decodeURIComponent(page.pathname))) return absent
  } catch {
    return absent
  }
  return { status: 'available', release: { version, url: page.href, sha256 } }
}

export async function pollAndroidUpdate(endpoint: string, currentVersion: string): Promise<Observation> {
  const source = publicHttpsUrl(endpoint)
  if (!source || typeof currentVersion !== 'string' || !versionPattern.test(currentVersion)) return absent

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<Observation>(resolve => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(unreachable)
    }, 8000)
  })
  try {
    return await Promise.race([readManifest(source, currentVersion, controller.signal), timeout])
  } catch {
    return unreachable
  } finally {
    clearTimeout(timer)
  }
}

export async function checkAndroidUpdate(endpoint: string, currentVersion: string): Promise<AndroidRelease | null> {
  const result = await pollAndroidUpdate(endpoint, currentVersion)
  return result.status === 'available' ? result.release : null
}
