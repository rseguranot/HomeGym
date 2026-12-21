import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Capacitor } from '@capacitor/core'
import { observeTraining, trainingBusy } from './guard'
import { watchSimulator } from './simulator'
import { pollAndroidUpdate, type AndroidRelease } from './android'
import { nativeAndroidUpdateAvailable, openAndroidInstaller, selectAndroidUpdate } from './native'

function AndroidOffer({ release, blocked }: { release: AndroidRelease; blocked: () => boolean }) {
  const [ticket, setTicket] = useState<string>()
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState('')
  const operation = useRef(false)

  async function verify() {
    if (operation.current || blocked()) return
    operation.current = true
    setTicket(undefined)
    setNotice('')
    setWorking(true)
    try {
      const result = await selectAndroidUpdate(release)
      if (result.status === 'verified') {
        setTicket(result.ticket)
        setNotice('APK verificada. Ya puedes abrir el instalador de Android.')
      } else setNotice('Selección cancelada.')
    } catch {
      setNotice('No se pudo verificar la APK. Vuelve a descargar la versión anunciada.')
    } finally {
      operation.current = false
      setWorking(false)
    }
  }

  async function install() {
    if (!ticket || operation.current || blocked()) return
    operation.current = true
    setWorking(true)
    setNotice('')
    try {
      const result = await openAndroidInstaller(ticket)
      if (result.status === 'permission-required') {
        setNotice('Autoriza a HomeGym a instalar aplicaciones desde esta fuente en Ajustes de Android. Luego vuelve a intentarlo.')
      } else {
        setTicket(undefined)
        setNotice('Confirma la actualización en el instalador de Android.')
      }
    } catch {
      setTicket(undefined)
      setNotice('No se pudo abrir el instalador. Verifica la APK de nuevo.')
    } finally {
      operation.current = false
      setWorking(false)
    }
  }

  return <aside className="panel">
    <a href={release.url} target="_blank" rel="noreferrer">
      Descargar HomeGym {release.version}
    </a>
    <details>
      <summary>Verificación SHA-256</summary>
      {release.sha256}
    </details>
    {nativeAndroidUpdateAvailable() && <>
      <button className="row" type="button" disabled={working} onClick={() => void verify()}>
        Verificar APK descargada
      </button>
      {ticket && <button className="large primary" type="button" disabled={working} onClick={() => void install()}>
        Instalar actualización
      </button>}
      {notice && <p role="status">{notice}</p>}
    </>}
  </aside>
}

export function Updates({ busy }: { busy: boolean }) {
  const [refresh, setRefresh] = useState(false)
  const training = useSyncExternalStore(observeTraining, trainingBusy)
  const saving = useRef(busy)
  useLayoutEffect(() => { saving.current = busy }, [busy])
  const [release, offer] = useState<AndroidRelease | null>(null)
  const [waiting, ready] = useState<ServiceWorker>()
  useEffect(() => {
    const endpoint = import.meta.env.VITE_ANDROID_UPDATE_URL
    if (Capacitor.isNativePlatform()) {
      if (!endpoint) return
      let sequence = 0
      const poll = () => {
        const request = ++sequence
        void pollAndroidUpdate(endpoint, __VERSION__).then(result => {
          if (request !== sequence || result.status === 'unreachable') return
          offer(result.status === 'available' ? result.release : null)
        })
      }
      poll()
      window.addEventListener('focus', poll)
      window.addEventListener('homegym:android-update-resume', poll)
      return () => {
        sequence++
        window.removeEventListener('focus', poll)
        window.removeEventListener('homegym:android-update-resume', poll)
      }
    }
    if (!import.meta.env.PROD || import.meta.env.MODE === 'lab' || import.meta.env.MODE === 'pilot') return
    const installable = import.meta.env.MODE === 'simulator' && location.pathname.startsWith('/instalar/')
    if (import.meta.env.MODE === 'simulator' && !installable) return watchSimulator(setRefresh)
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
      .register(installable ? '/instalar/sw.js' : '/sw.js', { updateViaCache: 'none' })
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
  if (release) return <AndroidOffer
    key={JSON.stringify([release.version, release.url, release.sha256.toLowerCase()])}
    release={release} blocked={() => saving.current || trainingBusy()}
  />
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
