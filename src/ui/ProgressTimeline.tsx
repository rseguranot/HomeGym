import { useEffect, useState } from 'react'
import type { DemoSnapshot } from '../data/planner'
import type { WeightUnit } from '../progress'
import type { Journal } from '../progress/journal'
import { demoTimeline } from '../progress/timeline'
import { trainingStore, type Session } from '../training'
import { local } from './Shared'

type Props = { snapshot: DemoSnapshot; journal: Journal; unit: WeightUnit }
const day = new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium' })

export function ProgressTimeline(props: Props) {
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="row">Línea de tiempo</summary>
    {open && <TimelineEntries key={props.snapshot.profile.id} {...props} />}
  </details>
}

function TimelineEntries({ snapshot, journal, unit }: Props) {
  const [sessions, set] = useState<Session[] | null>()
  const profileId = snapshot.profile.id
  useEffect(() => {
    let active = true
    trainingStore.finished(profileId).then(
      result => { if (active) set(result) },
      () => { if (active) set(null) },
    )
    return () => { active = false }
  }, [profileId])
  const entries = demoTimeline(snapshot, { ...journal, profileId }, sessions ?? [], unit,
    Intl.DateTimeFormat().resolvedOptions().timeZone)
  return <>
    {sessions === undefined && <small role="status">Consultando las sesiones guardadas…</small>}
    {sessions === null && <p role="alert">No se pudieron leer las sesiones. Cierra y abre la línea de tiempo para reintentar.</p>}
    <div role="list" aria-label="Historial de progreso">
      {entries.map(entry => <p role="listitem" key={entry.id}>
        <time dateTime={entry.date}>{day.format(local(entry.date))}</time> · <b>{entry.title}</b>
        <br />{entry.detail}
      </p>)}
    </div>
  </>
}
