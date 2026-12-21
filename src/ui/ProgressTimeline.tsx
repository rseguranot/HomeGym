import { useEffect, useState } from 'react'
import type { AccountCommand, AccountResult } from '../contracts/accounts'
import type { DemoSnapshot } from '../data/planner'
import { watchWorkoutReceipts } from '../integration/sync'
import type { WeightUnit } from '../progress'
import type { Journal } from '../progress/journal'
import { demoTimeline, timelineWithConflicts, type TimelineItem } from '../progress/timeline'
import { trainingStore, type Session } from '../training'
import { local } from './Shared'
import { onPageResume } from './page-resume'

type Remote = (command: AccountCommand, signal?: AbortSignal) => Promise<AccountResult>
type Props = { snapshot: DemoSnapshot; journal: Journal; unit: WeightUnit; remote?: Remote }
const day = new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium' })

export function ProgressTimeline(props: Props) {
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="row">Línea de tiempo</summary>
    {open && (props.remote
      ? <AccountEntries key={JSON.stringify([props.snapshot.profile.id, props.journal.revision, props.unit])}
          remote={props.remote} profileId={props.snapshot.profile.id} />
      : <TimelineEntries key={props.snapshot.profile.id} {...props} />)}
  </details>
}

function AccountEntries({ remote, profileId }: { remote: Remote; profileId: string }) {
  const [history, show] = useState<{ entries: readonly TimelineItem[]; localConflicts: readonly Session[] | null } | null>()
  useEffect(() => {
    let pending: AbortController | undefined
    function refresh() {
      if (document.hidden || pending) return
      const controller = new AbortController()
      pending = controller
      const { signal } = controller
      void (async () => {
        try {
          const result = await remote({ type: 'progressTimeline' }, signal)
          if (result.view.status !== 'active' || result.view.snapshot?.profile.id !== profileId ||
              !Array.isArray(result.timeline)) throw new Error('Historial de progreso no disponible.')
          signal.throwIfAborted()
          const localConflicts = await trainingStore.conflictedWorkouts(profileId).catch(() => null)
          if (!signal.aborted) show({ entries: result.timeline, localConflicts })
        } catch {
          if (!signal.aborted) show(null)
        } finally {
          if (pending === controller) pending = undefined
        }
      })()
    }
    refresh()
    const stop = onPageResume(refresh)
    const stopReceipts = watchWorkoutReceipts(profileId, () => {
      pending?.abort()
      pending = undefined
      refresh()
    })
    return () => {
      pending?.abort()
      stop()
      stopReceipts()
    }
  }, [profileId, remote])
  if (history === undefined) return <small role="status">Consultando tu historial…</small>
  if (!history) return <p role="alert">No pudimos consultar tu historial. Cierra y abre la línea de tiempo para reintentar.</p>
  const { entries, localConflicts } = history
  return <>
    <small>Incluye los entrenamientos sincronizados y los cierres de este dispositivo pendientes de revisión.</small>
    {localConflicts === null && <p role="alert">No se pudieron consultar los cierres de este dispositivo.</p>}
    <Entries entries={timelineWithConflicts(profileId, entries, localConflicts ?? [])} />
  </>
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
    <Entries entries={entries} />
  </>
}

function Entries({ entries }: { entries: readonly TimelineItem[] }) {
  return <div role="list" aria-label="Historial de progreso">
      {entries.map(entry => <p role="listitem" key={entry.id}>
        <time dateTime={entry.date}>{day.format(local(entry.date))}</time> · <b>{entry.title}</b>
        <br />{entry.detail}
      </p>)}
    </div>
}
