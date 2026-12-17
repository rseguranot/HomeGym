import { useEffect, useRef, useState } from 'react'
import type { AndroidDownload } from '../../contracts/android-download'
import { requestAndroidDownload } from '../../data/accountClient'

export function AndroidDownloadPanel() {
  const [release, offer] = useState<AndroidDownload>()
  const [busy, lock] = useState(false)
  const [notice, report] = useState('')
  const pending = useRef<AbortController>(undefined)

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!release) return
    const expiry = setTimeout(() => {
      offer(undefined)
      report('El enlace venció. Puedes preparar otro.')
    }, Math.min(120_000, Math.max(0, release.expiresAt - Date.now())))
    return () => clearTimeout(expiry)
  }, [release])

  async function prepare() {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    lock(true)
    offer(undefined)
    report('')
    try {
      const prepared = await requestAndroidDownload(controller.signal)
      if (!controller.signal.aborted) offer(prepared)
    } catch (error) {
      if (!controller.signal.aborted) report(error instanceof Error ? error.message : 'No se pudo preparar la descarga.')
    } finally {
      if (pending.current === controller) {
        pending.current = undefined
        if (!controller.signal.aborted) lock(false)
      }
    }
  }

  return <>
    <button type="button" className="row" disabled={busy} onClick={() => void prepare()}>
      Preparar APK de Android
    </button>
    {release && <a className="row" href={release.url} target="_blank" rel="noreferrer" onClick={event => {
      if (release.expiresAt <= Date.now()) {
        event.preventDefault()
        offer(undefined)
        report('El enlace venció. Puedes preparar otro.')
      }
    }}>Descargar HomeGym {release.version}</a>}
    {notice && <p role="status">{notice}</p>}
  </>
}
