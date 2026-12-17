import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { checkAndroidUpdate } from './android'

export function Updates({ busy }: { busy: boolean }) {
  const [release, offer] = useState<{ version: string; url: string; sha256: string } | null>(null)
  const [waiting, ready] = useState<ServiceWorker>()
  useEffect(() => {
    const endpoint =
      import.meta.env.VITE_ANDROID_UPDATE_URL ??
      'https://raw.githubusercontent.com/rseguranot/HomeGym/refs/heads/codex/e1-homegym/updates/android-debug.json'
    if (Capacitor.isNativePlatform()) {
      if (!endpoint) return
      const poll = () => {
        void checkAndroidUpdate(endpoint, __VERSION__)
          .then(offer)
          .catch(() => {})
      }
      poll()
      window.addEventListener('focus', poll)
      return () => window.removeEventListener('focus', poll)
    }
    // El simulador privado debe comprobar el acceso en cada carga.
    if (['lab', 'simulator'].includes(import.meta.env.MODE) || !import.meta.env.PROD || !('serviceWorker' in navigator)) return
    let reg: ServiceWorkerRegistration | undefined
    function check() {
      void reg?.update().catch(() => {})
    }
    const timer = setInterval(check, 60 * 60 * 1000)
    window.addEventListener('focus', check)
    void navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((r) => {
        reg = r
        function watch() {
          const previous = r.active
          if (!previous) return
          if (r.waiting && previous !== r.waiting) ready(r.waiting)
          const next = r.installing
          next?.addEventListener('statechange', () => {
            if (next.state === 'installed' && r.active === previous && previous !== next) ready(next)
            if (next.state === 'redundant' || next.state === 'activated')
              ready((current) => (current === next ? undefined : current))
          })
        }
        watch()
        r.addEventListener('updatefound', watch)
      })
      .catch(() => {})
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [])
  function install() {
    if (waiting?.state === 'activated' || waiting?.state === 'redundant') {
      location.reload()
      return
    }
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
    waiting?.postMessage('INSTALL')
  }
  if (release)
    return (
      <aside className="panel">
        <a href={release.url} target="_blank" rel="noreferrer">
          Descargar HomeGym {release.version}
        </a>
        <details>
          <summary>Verificación SHA-256</summary>
          {release.sha256}
        </details>
      </aside>
    )
  if (!waiting) return null
  return (
    <aside className="panel">
      Nueva versión disponible. Guarda tu respuesta antes de recargar.
      <button className="large primary" disabled={busy} onClick={install}>
        Actualizar ahora
      </button>
    </aside>
  )
}
