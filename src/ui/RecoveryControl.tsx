import { displayTime } from '../domain/display-time'
import { useEffect, useState } from 'react'
import type { Remote } from './weekSummary'
import type { Snapshot } from '../contracts'
import { recovery, type Recovery } from '../domain/recovery'
import { trainingStore } from '../training/storage'
import { Modal, iso, label } from './Shared'

type Props = {
  snapshot: Snapshot
  date: string
  apply: (action: Recovery) => Promise<void>
  select: (date: string) => void
  remote?: Remote
  busy: boolean
}

export function RecoveryControl({ snapshot, date, apply, select, busy, remote }: Props) {
  const [offer, setOffer] = useState<Recovery>()
  const [open, show] = useState(false)
  const [error, report] = useState('')
  useEffect(() => {
    let revision = 0
    async function check() {
      const current = ++revision
      const now = new Date()
      const today = iso(now)
      const dates = date === today
        ? snapshot.active?.days.filter(d => d.workout && d.date < today).map(d => d.date).reverse() ?? []
        : [date]
      try {
        const result = remote && dates.length ? await remote({ type: 'workoutOptions', revision: snapshot.revision }) : undefined
        if (current !== revision) return
        if (remote && (result?.view.status !== 'active' || result.view.snapshot?.profile.id !== snapshot.profile.id ||
            result.view.snapshot.revision !== snapshot.revision || !Array.isArray(result.recoveries))) {
          setOffer(undefined)
          return
        }
        for (const from of dates) {
          const proposal = remote ? result?.recoveries?.find(item => item.from === from) : recovery(snapshot, from, now)
          if (!proposal) continue
          const saved = await trainingStore.read(snapshot.profile.id, proposal.workoutId)
          if (current !== revision) return
          if (saved === null) {
            setOffer(proposal)
            return
          }
        }
      } catch { /* Sin historial verificable no se propone mover una sesión. */ }
      if (current === revision) setOffer(undefined)
    }
    if (open) return
    void check()
    window.addEventListener('focus', check)
    window.addEventListener('homegym:training-started', check)
    return () => {
      revision++
      window.removeEventListener('focus', check)
      window.removeEventListener('homegym:training-started', check)
    }
  }, [snapshot, date, open, remote])
  if (!offer) return null
  const proposal = offer
  const workout = snapshot.active?.days.find(d => d.date === proposal.from)?.workout
  if (!workout || workout.id !== proposal.workoutId) return null
  async function confirm() {
    try {
      await apply(proposal)
      show(false)
      select(proposal.to)
    } catch (err) {
      report(err instanceof Error ? err.message : 'No se pudo guardar el cambio. Revisa tu semana.')
    }
  }
  return <>
    <button className="row" disabled={busy} onClick={() => { report(''); show(true) }}>Recuperar sesión</button>
    {open && <Modal title="Recuperar sesión" close={() => show(false)}>
      <p>No tengo un registro de «{workout.title}» del {label(proposal.from)} en este dispositivo.</p>
      <p>¿La movemos al {label(proposal.to)} a las {displayTime(proposal.time)}? Dura {workout.minutes} minutos.{remote && ' Hora de Santo Domingo.'}</p>
      <p>Tus demás entrenamientos, comidas y horario habitual se mantienen.</p>
      {error && <p role="alert">{error}</p>}
      <button className="large primary" disabled={busy} onClick={confirm}>Confirmar cambio</button>
      <button className="row" disabled={busy} onClick={() => show(false)}>Omitir</button>
    </Modal>}
  </>
}
