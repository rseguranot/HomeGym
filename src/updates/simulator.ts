// Comparar el módulo de entrada permite reconocer dos avances con la misma versión Android.
// Nunca se inserta ni se ejecuta la respuesta de la consulta.
const entry = /^\/assets\/index-[\w-]+\.js$/
export function simulatorChanged(current: string, html: string) {
  if (!entry.test(current) || html.length > 32_768) return false
  const modules = [...html.matchAll(/<script\b[^>]*\btype="module"[^>]*\ssrc="([^"]+)"[^>]*>/gi)]
  const next = modules[0]?.[1]
  return modules.length === 1 && entry.test(next) && next !== current
}

export function watchSimulator(offer: (available: boolean) => void) {
  const src = document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? ''
  if (!src || !entry.test(src)) return
  let pending: AbortController | undefined
  async function check() {
    if (pending || document.hidden || !navigator.onLine) return
    const controller = new AbortController()
    pending = controller
    const timeout = setTimeout(() => controller.abort(), 8000)
    try {
      const response = await fetch('/index.html', {
        cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: controller.signal,
      })
      if (!response.ok || response.redirected ||
          !response.headers.get('content-type')?.startsWith('text/html')) return
      const html = await response.text()
      if (!controller.signal.aborted) offer(simulatorChanged(src, html))
    } catch {
      // Sin conexión se conserva la versión abierta. Se reintenta al volver.
    } finally {
      clearTimeout(timeout)
      pending = undefined
    }
  }
  const timer = setInterval(check, 15 * 60_000)
  window.addEventListener('focus', check)
  window.addEventListener('online', check)
  document.addEventListener('visibilitychange', check)
  return () => {
    pending?.abort()
    clearInterval(timer)
    window.removeEventListener('focus', check)
    window.removeEventListener('online', check)
    document.removeEventListener('visibilitychange', check)
  }
}
