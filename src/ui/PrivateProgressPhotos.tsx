import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ImageIcon } from 'lucide-react'
import { AccountRejection } from '../contracts/accounts'
import { validDate } from '../progress/core'
import { photoDatesChanged } from '../progress/reminder-photos'
import { maxPhotoBytes, type PhotoCommand, type PhotoFormat, type PhotoReference, type PhotoResponses } from '../progress/photos'
import { ProgressPhotos, type PhotoSelection, type ProgressPhoto } from './ProgressPhotos'
import { iso, local, Modal } from './Shared'
import { onPageResume } from './page-resume'

export type ProgressPhotoRequest = <C extends PhotoCommand>(command: C, signal: AbortSignal) => Promise<PhotoResponses[C['type']]>

type Preview = NonNullable<ProgressPhoto['preview']>
type Upload = { file: File; date: string; base64: string; format: PhotoFormat; photoId?: string }
type Action = { type: 'add' } | { type: 'remove'; photoId: string }
const empty: PhotoSelection = { first: null, second: null }
const dateLabel = new Intl.DateTimeFormat('es-DO', { dateStyle: 'long' })

function usePreview(id: string | null, request: ProgressPhotoRequest, attempt: number): Preview | undefined {
  const [result, set] = useState<{ id: string; attempt: number; request: ProgressPhotoRequest; preview: Preview }>()
  useEffect(() => {
    set(undefined)
    if (!id) return
    const controller = new AbortController()
    let url: string | undefined
    void (async () => {
      try {
        const { blob } = await request({ type: 'read', photoId: id }, controller.signal)
        if (controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        set({ id, attempt, request, preview: { state: 'ready', src: url } })
      } catch {
        if (!controller.signal.aborted) set({ id, attempt, request, preview: { state: 'error' } })
      }
    })()
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, request, attempt])
  if (!id) return
  if (result?.id === id && result.attempt === attempt && result.request === request) return result.preview
  return { state: 'loading' }
}

function readPhoto(file: File, signal: AbortSignal): Promise<Pick<Upload, 'base64' | 'format'>> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => signal.removeEventListener('abort', abort)
    reader.onabort = () => reject(signal.reason)
    reader.onerror = () => reject(reader.error)
    reader.onload = () => {
      try {
        signal.throwIfAborted()
        const base64 = String(reader.result).split(',')[1] ?? ''
        const prefix = atob(base64.slice(0, 12))
        const format = prefix.startsWith('\x89PNG\r\n\x1a\n') ? 'png'
          : prefix.startsWith('\xff\xd8\xff') ? 'jpeg' : undefined
        if (!format || (file.type && file.type !== 'image/' + format)) throw new Error('Revisa el formato de la foto.')
        resolve({ base64, format })
      } catch (error) {
        reject(error)
      }
    }
    reader.readAsDataURL(file)
  })
}

export function PrivateProgressPhotos({ request }: { request: ProgressPhotoRequest }) {
  const [openedFor, open] = useState<ProgressPhotoRequest>()
  useEffect(() => {
    if (openedFor && openedFor !== request) open(undefined)
  }, [openedFor, request])
  return <>
    <button type="button" className="row" onClick={() => open(() => request)}>
      <ImageIcon size={18} aria-hidden="true" /> Fotos de Progreso
    </button>
    {openedFor === request && <PrivatePhotosDialog request={request} close={() => open(undefined)} />}
  </>
}

function PrivatePhotosDialog({ request, close }: { request: ProgressPhotoRequest; close: () => void }) {
  const [list, setList] = useState<readonly PhotoReference[]>([])
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading')
  const [refresh, reload] = useState(0)
  const [selection, setSelection] = useState<PhotoSelection>(empty)
  const [attempts, retryPreview] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [action, setAction] = useState<Action>()
  const [date, setDate] = useState('')
  const [file, setFile] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const upload = useRef<Upload>(undefined)
  const mutation = useRef<AbortController>(undefined)
  const listPending = useRef(true)
  const comparison = useRef<HTMLDivElement>(null)
  const first = status === 'ready' && list.some(item => item.photoId === selection.first) ? selection.first : null
  const second = status === 'ready' && list.some(item => item.photoId === selection.second) ? selection.second : null
  const firstPreview = usePreview(first, request, attempts.get(first ?? '') ?? 0)
  const secondPreview = usePreview(second === first ? null : second, request, attempts.get(second ?? '') ?? 0)

  useEffect(() => {
    const controller = new AbortController()
    listPending.current = true
    void (async () => {
      try {
        const entries = await request({ type: 'list' }, controller.signal)
        if (controller.signal.aborted) return
        setList(entries)
        setSelection(current => ({
          first: entries.some(item => item.photoId === current.first) ? current.first : null,
          second: entries.some(item => item.photoId === current.second) ? current.second : null,
        }))
        setAction(current => current?.type === 'remove' && !entries.some(item => item.photoId === current.photoId)
          ? undefined : current)
        setStatus('ready')
      } catch {
        if (!controller.signal.aborted) setStatus('error')
      } finally {
        if (!controller.signal.aborted) listPending.current = false
      }
    })()
    return () => controller.abort()
  }, [request, refresh])
  useEffect(() => () => mutation.current?.abort(), [])

  const refreshList = useCallback(() => {
    listPending.current = true
    setStatus('loading')
    reload(value => value + 1)
  }, [])

  useEffect(() => onPageResume(event => {
    if (document.hidden || (listPending.current && event.type !== 'online')) return
    setMessage('')
    refreshList()
  }), [refreshList])

  function cancelAction() {
    upload.current = undefined
    setFile(undefined)
    setError('')
    setAction(undefined)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!action || mutation.current) return
    if (action.type === 'remove' && status !== 'ready') return
    if (action.type === 'add') {
      if (!validDate(date) || date.startsWith('0000-') || date > iso(new Date())) {
        setError('Elige una fecha válida hasta hoy.')
        return
      }
      if (!file || !file.size || file.size > maxPhotoBytes ||
          (file.type && file.type !== 'image/jpeg' && file.type !== 'image/png')) {
        setError('Elige una foto JPEG o PNG de hasta 2 MiB.')
        return
      }
    }
    const controller = new AbortController()
    mutation.current = controller
    const { signal } = controller
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (action.type === 'remove') {
        const { pending } = await request({ type: 'remove', photoId: action.photoId }, signal)
        signal.throwIfAborted()
        setMessage(pending ? 'La foto ya no está visible. El borrado sigue pendiente.' : 'Foto eliminada.')
      } else if (file) {
        if (upload.current?.file !== file || upload.current.date !== date) {
          const encoded = await readPhoto(file, signal)
          signal.throwIfAborted()
          upload.current = { file, date, ...encoded }
        }
        const current = upload.current
        if (!current.photoId) {
          const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
          const reserved = await request({ type: 'reserve', date, timeZone }, signal)
          signal.throwIfAborted()
          current.photoId = reserved.photoId
        }
        try {
          await request({ type: 'confirm', photoId: current.photoId, format: current.format, base64: current.base64 }, signal)
        } catch (error) {
          if (!signal.aborted && error instanceof AccountRejection && (error.status === 404 || error.status === 410)) {
            current.photoId = undefined
            setError('La reserva de la foto ya no está disponible. Pulsa Guardar foto para volver a intentar.')
            return
          }
          throw error
        }
        signal.throwIfAborted()
        setMessage('Foto guardada.')
      }
      window.dispatchEvent(new Event(photoDatesChanged))
      cancelAction()
      refreshList()
    } catch {
      if (!signal.aborted) setError(action.type === 'remove'
        ? 'No se pudo confirmar el borrado. Puedes reintentar o volver a consultar la lista.'
        : 'No se pudo guardar la foto. Revisa el archivo o vuelve a intentar.')
    } finally {
      mutation.current = undefined
      if (!signal.aborted) setBusy(false)
    }
  }

  const photos = list.map(({ photoId, date: day }) => ({
    id: photoId, date: day, preview: photoId === first ? firstPreview : photoId === second ? secondPreview : undefined,
  }))
  const removal = status === 'ready' && action?.type === 'remove' ? list.find(item => item.photoId === action.photoId) : undefined
  return <Modal title="Fotos de Progreso" close={close}>
    <div ref={comparison}>
      <ProgressPhotos embedded photos={photos} selection={selection} status={status} busy={busy || !!action}
        addDisabled={status !== 'ready'}
        onSelect={(slot, id) => { setSelection(current => ({ ...current, [slot]: id })); setMessage('') }}
        onCompare={(a, b) => {
          const dates = [a, b].map(id => list.find(item => item.photoId === id)?.date)
          if (dates[0] && dates[1]) setMessage('Comparas las fotos del ' + dateLabel.format(local(dates[0])) +
            ' y del ' + dateLabel.format(local(dates[1])) + '.')
          comparison.current?.querySelector('figure')?.scrollIntoView?.({ block: 'nearest' })
        }}
        onAdd={() => { setDate(iso(new Date())); setAction({ type: 'add' }); setMessage('') }}
        onRemove={photoId => { setAction({ type: 'remove', photoId }); setMessage('') }}
        onRetry={id => {
          if (id) retryPreview(current => new Map(current).set(id, (current.get(id) ?? 0) + 1))
          else refreshList()
        }} />
    </div>
    {action && <form onSubmit={submit} noValidate>
      {action.type === 'add' ? <>
        <label>Fecha de la foto
          <input type="date" value={date} max={iso(new Date())} disabled={busy} onChange={event => setDate(event.target.value)} />
        </label>
        <label>Archivo de foto
          <input type="file" accept="image/jpeg,image/png" disabled={busy}
            onChange={event => setFile(event.target.files?.[0])} />
        </label>
      </> : <p>¿Quieres eliminar la foto{removal ? ' del ' + dateLabel.format(local(removal.date)) : ''}?</p>}
      {error && <p role="alert">{error}</p>}
      <button className="row" type="submit" disabled={busy || (action.type === 'remove' && status !== 'ready')}>
        {action.type === 'add' ? 'Guardar foto' : 'Confirmar eliminación'}
      </button>
      <button className="row" type="button" disabled={busy} onClick={() => {
        if (action.type === 'remove' && error) refreshList()
        cancelAction()
      }}>Cancelar</button>
      {busy && <p role="status">{action.type === 'add' ? 'Guardando foto…' : 'Eliminando foto…'}</p>}
    </form>}
    <output aria-live="polite">{message}</output>
  </Modal>
}
