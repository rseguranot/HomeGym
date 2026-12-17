import { useState } from 'react'
import { CalendarDays, ChevronRight } from 'lucide-react'
import type { Action, Snapshot } from '../contracts'
import { pausedOn, workoutsToPause } from '../domain/breaks'
import { Modal, local } from './Shared'

type Props = {
  snapshot: Snapshot
  date: string
  busy: boolean
  apply: (action: Action) => Promise<void>
}

const format = (date: string) => local(date).toLocaleDateString('es-DO', { dateStyle: 'medium' })

export function BreakControl({ snapshot, date, busy, apply }: Props) {
  const [open, show] = useState(false)
  const [from, start] = useState(date)
  const [through, end] = useState(date)
  const [error, report] = useState('')
  const breaks = snapshot.trainingBreaks ?? []
  const paused = pausedOn(breaks, date)
  const valid = !!from && through >= from
  const affected = valid ? workoutsToPause(snapshot, { type: 'trainingBreak', from, through, paused: true }) : []
  const days = snapshot.active?.days ?? []
  const outside = days.length && (from < days[0].date || through > days[days.length - 1].date)
  const preview = affected.length
    ? 'En tu semana activa, el descanso afectaría ' + affected.length +
      (affected.length === 1 ? ' entrenamiento' : ' entrenamientos') +
      ' (' + affected.map(item => format(item.date)).join(', ') + ').'
    : 'El descanso no quitaría entrenamientos de tu semana activa.'

  async function save(first: string, last: string, value: boolean) {
    report('')
    try {
      await apply({ type: 'trainingBreak', from: first, through: last, paused: value })
      show(false)
    } catch (err) {
      report(err instanceof Error ? err.message : 'No se pudo guardar. Intenta de nuevo.')
    }
  }

  return (
    <>
      <button className="row" disabled={busy} onClick={() => {
        start(date)
        end(date)
        report('')
        show(true)
      }}>
        <CalendarDays size={17} />
        {paused ? 'Editar descanso' : 'Programar descanso'}
        <ChevronRight size={18} />
      </button>
      {open && (
        <Modal title="Descansos programados" close={() => show(false)}>
          <p>Elige un día o varios seguidos. Se pausa solo el entrenamiento. Las comidas y tu horario habitual se mantienen.</p>
          <form onSubmit={event => {
            event.preventDefault()
            void save(from, through, true)
          }}>
            <label>Desde
              <input type="date" required value={from} onChange={event => {
                report('')
                const value = event.target.value
                if (through === from || value > through) end(value)
                start(value)
              }} />
            </label>
            <label>Hasta
              <input type="date" required value={through} min={from} onChange={event => { report(''); end(event.target.value) }} />
            </label>
            {valid && <p role="status">{preview}{outside ? ' El conteo solo incluye la semana activa.' : ''}</p>}
            <button className="large primary" disabled={busy}>Guardar descanso</button>
            {breaks.some(item => item.from <= through && item.through >= from) && (
              <button className="large secondary" type="button" disabled={busy || !from || through < from}
                onClick={() => void save(from, through, false)}>Reactivar fechas elegidas</button>
            )}
          </form>
          {error && <p role="alert">{error}</p>}
          {breaks.map(item => (
            <button key={item.from} className="row" disabled={busy} onClick={() => {
              report('')
              start(item.from)
              end(item.through)
            }}>
              {format(item.from)}{item.from !== item.through && ' – ' + format(item.through)}
              <ChevronRight size={18} />
            </button>
          ))}
        </Modal>
      )}
    </>
  )
}
