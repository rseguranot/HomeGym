import { useRef, useState } from 'react'
import { ImageIcon } from 'lucide-react'
import { ProgressPhotos, type PhotoSelection, type PhotoSlot, type ProgressPhoto } from './ProgressPhotos'
import { demoExampleDates as dates, demoPhotoDates, markDemoPhotoAdded } from '../progress/reminder-photos'
import { Modal, local } from './Shared'

const examples: readonly ProgressPhoto[] = dates.map(date => ({
  id: date, date, preview: { state: 'ready', src: '/media/progreso-ejemplo.webp' },
}))
const shortDate = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'long' })

export function DemoProgressPhotos({ profileId }: { profileId: string }) {
  const [open, setOpen] = useState(false)
  const [added, setAdded] = useState(() => {
    try { return demoPhotoDates(profileId).includes(dates[2]) }
    catch { return false }
  })
  const [selection, setSelection] = useState<PhotoSelection>({ first: dates[0], second: dates[1] })
  const [message, setMessage] = useState('')
  const comparison = useRef<HTMLDivElement>(null)

  function select(slot: PhotoSlot, id: string | null) {
    setSelection(current => ({ ...current, [slot]: id }))
    setMessage('')
  }

  function add() {
    try {
      markDemoPhotoAdded(profileId)
      setAdded(true)
      select('second', dates[2])
      setMessage('Agregaste una fecha de ejemplo.')
    } catch {
      setMessage('No se pudo guardar la fecha de ejemplo en este dispositivo.')
    }
  }

  function compare(first: string, second: string) {
    setMessage(`Comparas las fotos del ${shortDate.format(local(first))} y del ${shortDate.format(local(second))}.`)
    comparison.current?.querySelector('figure')?.scrollIntoView?.({ block: 'nearest' })
  }

  return <>
    <button className="row" type="button" onClick={() => setOpen(true)}>
      <ImageIcon size={18} aria-hidden="true" /> Fotos de Progreso
    </button>
    {open && <Modal title="Fotos de Progreso" close={() => setOpen(false)}>
      <p>Esta vista usa fotos ficticias.</p>
      <div ref={comparison}>
        <ProgressPhotos embedded photos={added ? examples : examples.slice(0, 2)} selection={selection}
          addDisabled={added} onSelect={select} onCompare={compare} onAdd={add} />
      </div>
      <output aria-live="polite">{message}</output>
    </Modal>}
  </>
}
