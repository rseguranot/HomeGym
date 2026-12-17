import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  maxPhotoBytes, type PhotoExportCommand, type PhotoExportEntry, type PhotoExportResponses,
} from '../../progress/photos'
import { local } from '../Shared'

export type PhotoExportRequest = <C extends PhotoExportCommand>(
  command: C, signal: AbortSignal,
) => Promise<PhotoExportResponses[C['type']]>

const dateLabel = new Intl.DateTimeFormat('es-DO', { dateStyle: 'long' })
const firstPage = [undefined]
type Cursors = readonly (PhotoExportEntry | undefined)[]

export function PhotoExportPanel({ request }: { request: PhotoExportRequest }) {
  const [open, setOpen] = useState(false)
  const content = useId()
  return <>
    <button type="button" className="row" aria-expanded={open} aria-controls={open ? content : undefined}
      onClick={() => setOpen(value => !value)}>
      {open ? 'Cerrar descarga de fotos' : 'Descargar mis fotos'}
    </button>
    {open && <PhotoExportPage content={content} request={request} />}
  </>
}

function PhotoExportPage({ content, request }: { content: string; request: PhotoExportRequest }) {
  const [page, setPage] = useState<PhotoExportResponses['exportPage']>()
  const [cursors, setCursors] = useState<Cursors>(firstPage)
  const [busy, setBusy] = useState<'page' | 'file'>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef<AbortController>(undefined)
  const urls = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useLayoutEffect(() => {
    const downloads = urls.current
    return () => {
      pending.current?.abort()
      pending.current = undefined
      for (const [url, timer] of downloads) {
        clearTimeout(timer)
        URL.revokeObjectURL(url)
      }
      downloads.clear()
    }
  }, [])

  async function run(kind: 'page' | 'file', work: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(kind)
    setError('')
    setNotice('')
    try {
      await work(controller.signal)
    } catch {
      if (!controller.signal.aborted) setError(kind === 'page'
        ? 'No se pudieron consultar tus fotos. Inténtalo de nuevo.'
        : 'No se pudo descargar esa foto. Inténtalo de nuevo.')
    } finally {
      if (pending.current === controller) {
        pending.current = undefined
        setBusy(undefined)
      }
    }
  }

  function load(target: Cursors) {
    void run('page', async signal => {
      const after = target.at(-1)
      const result = await request(after ? { type: 'exportPage', after } : { type: 'exportPage' }, signal)
      signal.throwIfAborted()
      setPage(result)
      setCursors(target)
    })
  }

  const loadFirst = useEffectEvent(() => load(firstPage))
  useEffect(() => { loadFirst() }, [])

  function download(photo: PhotoExportEntry) {
    void run('file', async signal => {
      const { entry, blob } = await request({ type: 'exportFile', photoId: photo.photoId }, signal)
      signal.throwIfAborted()
      if (entry.photoId !== photo.photoId || entry.date !== photo.date || !blob.size ||
          blob.size > maxPhotoBytes || (blob.type !== 'image/jpeg' && blob.type !== 'image/png')) {
        throw new Error('La respuesta no coincide con la foto solicitada.')
      }

      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'homegym-foto-' + photo.date + (blob.type === 'image/png' ? '.png' : '.jpg')
      urls.current.set(url, setTimeout(() => {
        urls.current.delete(url)
        URL.revokeObjectURL(url)
      }, 0))
      link.click()
      setNotice('Se inició la descarga de la foto.')
    })
  }

  return <div id={content} role="region" aria-label="Descarga privada de fotos">
    {busy && <p role="status">{busy === 'page' ? 'Consultando fotos…' : 'Preparando la descarga…'}</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!page && error && <button type="button" className="row" onClick={() => load(firstPage)}>Volver a intentar</button>}
    {page && <>
      {!page.entries.length && <p>{cursors.length === 1 ? 'Aún no tienes fotos.' : 'No hay fotos en esta página.'}</p>}
      {page.entries.map((photo, index) => (
        <button key={photo.photoId} type="button" className="row" disabled={!!busy}
          aria-label={`Descargar foto del ${dateLabel.format(local(photo.date))}, fila ${index + 1}`}
          onClick={() => download(photo)}>
          Descargar foto del {dateLabel.format(local(photo.date))}
        </button>
      ))}
      {(cursors.length > 1 || page.next) && <p>Página {cursors.length}</p>}
      {cursors.length > 1 && <button type="button" className="row" disabled={!!busy}
        onClick={() => load(cursors.slice(0, -1))}>Página anterior</button>}
      {page.next && <button type="button" className="row" disabled={!!busy}
        onClick={() => load([...cursors, page.next])}>Página siguiente</button>}
    </>}
  </div>
}
