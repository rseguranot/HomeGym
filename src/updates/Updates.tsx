import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Capacitor } from '@capacitor/core'
import { observeTraining, trainingBusy } from './guard'
import { watchSimulator } from './simulator'
import { checkAndroidUpdate } from './android'

export function Updates({ busy }: { busy: boolean }) {
  const [refresh, setRefresh] = useState(false)
  const training = useSyncExternalStore(observeTraining, trainingBusy)
  const saving = useRef(busy)
  useLayoutEffect(() => { saving.current = busy }, [busy])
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
    if (!import.meta.env.PROD || import.meta.env.MODE === 'lab' || import.meta.env.MODE === 'pilot') return
    if (import.meta.env.MODE === 'simulator') return watchSimulator(setRefresh)
    if (!('serviceWorker' in navigator)) return
    let disposed = false
    let unsubscribe: (() => void) | undefined
    let reg: ServiceWorkerRegistration | undefined
    function check() {
      void reg?.update().catch(() => {})
    }
    const timer = setInterval(check, 60 * 60 * 1000)
    window.addEventListener('focus', check)
    void navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((r) => {
        if (disposed) return
        reg = r
        function watch() {
          const previous = r.active
          if (!previous) return
          if (r.waiting && previous !== r.waiting) ready(r.waiting)
          const next = r.installing
          next?.addEventListener('statechange', () => {
            if (disposed) return
            if (next.state === 'installed' && r.active === previous && previous !== next) ready(next)
            if (next.state === 'redundant' || next.state === 'activated')
              ready((current) => (current === next ? undefined : current))
          })
        }
        watch()
        r.addEventListener('updatefound', watch)
        unsubscribe = () => r.removeEventListener('updatefound', watch)
      })
      .catch(() => {})
    return () => {
      disposed = true
      unsubscribe?.()
      clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [])
  const cancelInstall = useRef<() => void>(undefined)
  useEffect(() => () => cancelInstall.current?.(), [])
  function install() {
    if (saving.current || trainingBusy() || cancelInstall.current) return
    if (refresh || waiting?.state === 'activated' || waiting?.state === 'redundant') {
      location.reload()
      return
    }
    if (!waiting) return
    const sw = navigator.serviceWorker
    function activated() {
      cancelInstall.current?.()
      if (saving.current || trainingBusy() || document.hidden || document.querySelector('dialog[open]')) {
        setRefresh(true)
      } else location.reload()
    }
    const timeout = setTimeout(() => cancelInstall.current?.(), 15000)
    cancelInstall.current = () => {
      clearTimeout(timeout)
      sw.removeEventListener('controllerchange', activated)
      cancelInstall.current = undefined
    }
    sw.addEventListener('controllerchange', activated)
    waiting.postMessage('INSTALL')
  }
  if (training || busy) return null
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
  if (!waiting && !refresh) return null
  return (
    <aside className="panel">
      Nueva versión disponible. Guarda tu respuesta antes de recargar.
      <button className="large primary" disabled={busy} onClick={install}>
        Actualizar ahora
      </button>
    </aside>
  )
}
