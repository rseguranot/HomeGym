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

async function readManifest(source: URL, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(source.href, {
    signal,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok || response.redirected || (response.url && new URL(response.url).origin !== source.origin)) {
    return null
  }
  return response.json()
}

export async function checkAndroidUpdate(
  endpoint: string,
  currentVersion: string,
): Promise<{ version: string; url: string; sha256: string } | null> {
  const source = publicHttpsUrl(endpoint)
  if (!source || typeof currentVersion !== 'string' || !versionPattern.test(currentVersion)) return null

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>(resolve => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(null)
    }, 8000)
  })
  try {
    const data = await Promise.race([readManifest(source, controller.signal), timeout])
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const { version, url, sha256 } = data as Record<string, unknown>
    if (typeof version !== 'string' || !versionPattern.test(version) || !isNewer(version, currentVersion)) return null
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) return null
    const page = publicHttpsUrl(url)
    if (!page || page.origin !== source.origin || /\.apk\/?$/i.test(decodeURIComponent(page.pathname))) return null
    return { version, url: page.href, sha256 }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
