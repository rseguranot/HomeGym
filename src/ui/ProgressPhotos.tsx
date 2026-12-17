import { useId, useState } from 'react'
import { ArrowLeft, ImageIcon } from 'lucide-react'
import { Brand, local } from './Shared'
import './progress-photos.css'

export type ProgressPhoto = {
  id: string
  date: string
  preview?:
    | { state: 'loading' | 'error' }
    | { state: 'ready'; src: string }
}

export type PhotoSlot = 'first' | 'second'
export type PhotoSelection = Readonly<Record<PhotoSlot, string | null>>

export type ProgressPhotosProps = {
  photos: readonly ProgressPhoto[]
  selection: PhotoSelection
  embedded?: boolean
  status?: 'loading' | 'error' | 'ready'
  busy?: boolean
  addDisabled?: boolean
  onBack?: () => void
  onSelect: (slot: PhotoSlot, id: string | null) => void
  onCompare: (firstId: string, secondId: string) => void
  onAdd: () => void
  onRetry?: (photoId?: string) => void
  /** Solicita la confirmación en el contenedor. */
  onRemove?: (photoId: string) => void
}

const slots = [
  { id: 'first', dateLabel: 'Primera fecha', photoLabel: 'Primera foto' },
  { id: 'second', dateLabel: 'Segunda fecha', photoLabel: 'Segunda foto' },
] as const
const shortDate = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short' })
const optionDate = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short', year: '2-digit' })
const fullDate = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'long', year: 'numeric' })

function previewSource(photo?: ProgressPhoto) {
  if (photo?.preview?.state !== 'ready') return
  // El contenedor controla las URLs de Blob. La demo usa un recurso ficticio incluido en la app.
  const { src } = photo.preview
  if (src.startsWith('blob:') || src === '/media/progreso-ejemplo.webp') return src
}

export function ProgressPhotos({
  photos, selection, embedded = false, status = 'ready', busy = false, addDisabled = false,
  onBack, onSelect, onCompare, onAdd, onRetry, onRemove,
}: ProgressPhotosProps) {
  const title = useId()
  const [failed, setFailed] = useState<Partial<Record<PhotoSlot, string>>>({})
  const available = status === 'ready' ? [...photos].sort((a, b) => a.date.localeCompare(b.date)) : []
  const panels = slots.map(slot => {
    const photo = available.find(item => item.id === selection[slot.id])
    const src = previewSource(photo)
    const key = JSON.stringify([photo?.id, src])
    const error = photo?.preview?.state === 'error' ||
      (photo?.preview?.state === 'ready' && (!src || failed[slot.id] === key))
    return { ...slot, photo, src, key, error }
  })
  const [first, second] = panels
  const canCompare = first.photo && second.photo && first.photo.date !== second.photo.date &&
    first.src && second.src && !first.error && !second.error
  const counts = new Map<string, number>()
  const options = available.map(photo => {
    const occurrence = (counts.get(photo.date) ?? 0) + 1
    counts.set(photo.date, occurrence)
    return { photo, occurrence }
  })

  return (
    <section className="progress-photos" aria-labelledby={embedded ? undefined : title}
      aria-label={embedded ? 'Comparación de fotos' : undefined}>
      {!embedded && <header className="top progress-photos__brand">
        <Brand />
      </header>}
      {onBack && <button type="button" className="icon" aria-label="Volver a Progreso" onClick={onBack}>
        <ArrowLeft aria-hidden="true" />
      </button>}
      {!embedded && <h1 id={title}>Fotos de Progreso</h1>}
      <p>Solo tú puedes ver estas fotos.</p>
      {status === 'loading' && <p role="status">Cargando fechas…</p>}
      {status === 'error' && <>
        <p role="alert">No se pudieron cargar tus fotos.</p>
        {onRetry && <button type="button" className="row" disabled={busy} onClick={() => onRetry()}>Reintentar</button>}
      </>}
      {status === 'ready' && !available.length && <p>Aún no tienes fotos de progreso.</p>}
      <div className="progress-photos__pair" aria-busy={status === 'loading'}>
        {panels.map(({ id, photoLabel, photo, src, key, error }) => (
          <figure className="progress-photos__panel" key={id} aria-label={photoLabel}>
            <figcaption>{photo ? <time dateTime={photo.date}>{shortDate.format(local(photo.date))}</time> : 'Sin fecha'}</figcaption>
            <div className="progress-photos__frame">
              {photo && src && !error ? (
                <img key={key} src={src} alt={photoLabel + ' de progreso del ' + fullDate.format(local(photo.date))}
                  onError={() => setFailed(previous => ({ ...previous, [id]: key }))} />
              ) : (
                <div className="progress-photos__placeholder">
                  <ImageIcon aria-hidden="true" />
                  {error ? <span role="alert">Foto no disponible</span>
                    : photo ? <span role="status">Cargando foto…</span> : <span>Sin foto</span>}
                  {error && photo && onRetry && <button type="button" className="row" disabled={busy}
                    aria-label={'Reintentar ' + photoLabel.toLowerCase()} onClick={() => {
                      setFailed(previous => ({ ...previous, [id]: undefined }))
                      onRetry(photo.id)
                    }}>Reintentar</button>}
                </div>
              )}
            </div>
          </figure>
        ))}
      </div>
      <div className="progress-photos__pair progress-photos__dates">
        {panels.map(({ id, dateLabel, photo }) => (
          <select key={id} aria-label={dateLabel} value={photo?.id ?? ''} disabled={busy || !available.length}
            onChange={event => onSelect(id, event.currentTarget.value || null)}>
            <option value="">Elegir fecha</option>
            {options.map(({ photo: item, occurrence }) => (
              <option key={item.id} value={item.id}>
                {optionDate.format(local(item.date))}{counts.get(item.date)! > 1 && ' · Foto ' + occurrence}
              </option>
            ))}
          </select>
        ))}
      </div>
      {status === 'ready' && !canCompare && <p>Elige dos fotos disponibles de fechas distintas para comparar.</p>}
      <div className="progress-photos__actions">
        <button type="button" className="large primary" disabled={busy || !canCompare} onClick={() => {
          if (canCompare && first.photo && second.photo) onCompare(first.photo.id, second.photo.id)
        }}>Comparar</button>
        <button type="button" className="large secondary" disabled={busy || addDisabled} onClick={onAdd}>Agregar foto</button>
      </div>
      {onRemove && <div className="progress-photos__pair">
        {panels.map(({ id, photo, photoLabel }) => <div key={id}>
          {photo && <button type="button" className="row" disabled={busy}
            aria-label={'Eliminar ' + photoLabel.toLowerCase()} onClick={() => onRemove(photo.id)}>Eliminar foto</button>}
        </div>)}
      </div>}
    </section>
  )
}
