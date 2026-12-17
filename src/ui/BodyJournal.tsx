import { ProgressTimeline } from './ProgressTimeline'
import { coachSummary } from '../progress/coach-summary'
import type { DemoSnapshot } from '../data/planner'
import { TrendChart } from './TrendChart'
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import { parts } from '../progress/core'
import {
  displayWeight, JournalConflict, journalTrends, readJournal, readUnit, removeJournal, saveJournal,
  unitEvent, type Journal, type JournalDay, type JournalRecord,
} from '../progress/journal'
import type { BodyPart, WeightUnit } from '../progress'
import { iso, local, Modal } from './Shared'

type Props = { profileId: string; age: number; snapshot?: DemoSnapshot }
type Dialog =
  | { mode: 'edit'; unit: WeightUnit; record?: JournalRecord }
  | { mode: 'remove'; record: JournalRecord }

const names: Record<BodyPart | 'weight', string> = {
  weight: 'Peso', waist: 'Cintura', abdomen: 'Abdomen', chest: 'Pecho', arms: 'Brazos', legs: 'Piernas',
}
const periods = { week: 'Esta semana', month: 'Este mes', last: 'Últimos dos registros' }
const formatDate = (day: string) => local(day).toLocaleDateString('es-DO', {
  day: 'numeric', month: 'short', year: 'numeric',
})
const number = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2, useGrouping: false })
const amount = (value: number) => value > 0 && value < 0.01 ? 'menos de 0.01' : number.format(value)

function subscribeUnit(refresh: () => void) {
  window.addEventListener(unitEvent, refresh)
  window.addEventListener('storage', refresh)
  return () => {
    window.removeEventListener(unitEvent, refresh)
    window.removeEventListener('storage', refresh)
  }
}

function summary(record: JournalRecord, unit: WeightUnit) {
  const weight = displayWeight(record, unit)
  const details = weight === undefined ? [] : ['Peso ' + amount(weight) + ' ' + unit]
  for (const part of parts) {
    const cm = record.measures?.[part]
    if (cm !== undefined) details.push(names[part] + ' ' + amount(cm) + ' cm')
  }
  return details.join(' · ')
}

function editWeight(record: JournalRecord | undefined, unit: WeightUnit) {
  if (!record?.weight) return ''
  if (record.weight.unit === unit) return String(record.weight.value)
  return String(Number(displayWeight(record, unit)!.toFixed(2)))
}

function values(form: HTMLFormElement, { record, unit }: Extract<Dialog, { mode: 'edit' }>): JournalDay {
  const data = new FormData(form)
  const measures: Partial<Record<BodyPart, number>> = {}
  for (const part of parts) {
    const cm = data.get(part)
    if (cm) measures[part] = Number(cm)
  }
  const value = data.get('weight')
  // Al editar solo una medida, conservar el peso original aunque se muestre convertido.
  const weight = value === editWeight(record, unit) ? record?.weight :
    value ? { unit, value: Number(value) } : undefined
  return { date: String(data.get('date')), weight, measures }
}

export function BodyJournal({ profileId, age, snapshot }: Props) {
  if (!profileId.trim() || !Number.isInteger(age) || age < 15 || age > 110) return null
  return <ProfileJournal key={JSON.stringify([profileId, age])} profileId={profileId} age={age} snapshot={snapshot} />
}

function ProfileJournal({ profileId, age, snapshot }: Props) {
  const unit = useSyncExternalStore(subscribeUnit, () => readUnit(profileId), () => 'lb' as const)
  const [journal, setJournal] = useState<Journal>()
  const [dialog, open] = useState<Dialog>()
  const [error, fail] = useState('')
  const [notice, notify] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, reload] = useState(0)
  const today = iso(new Date())

  useEffect(() => {
    let active = true
    readJournal(profileId).then(
      result => { if (active) setJournal(result) },
      () => { if (active) fail('No se pudo abrir la bitácora de este dispositivo.') },
    )
    return () => { active = false }
  }, [profileId, attempt])

  function show(next?: Dialog) {
    fail('')
    notify('')
    open(next)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!journal || !dialog || busy) return
    setBusy(true)
    fail('')
    try {
      const next = dialog.mode === 'remove'
        ? await removeJournal(profileId, journal.revision, dialog.record.date)
        : await saveJournal(profileId, journal.revision, values(event.currentTarget, dialog),
          age, iso(new Date()), dialog.record?.date)
      setJournal(next)
      window.dispatchEvent(new Event('homegym:journal'))
      open(undefined)
      notify(dialog.mode === 'remove' ? 'Registro eliminado.' : 'Registro guardado.')
    } catch (cause) {
      if (cause instanceof JournalConflict) {
        open(undefined)
        setJournal(undefined)
        reload(value => value + 1)
        notify('La bitácora cambió en otra pestaña. Revisa el historial antes de volver a editar.')
      } else {
        fail(cause instanceof Error && !(cause instanceof DOMException)
          ? cause.message : 'No se pudo guardar el cambio en este dispositivo.')
      }
    } finally {
      setBusy(false)
    }
  }

  const history = [...(journal?.records ?? [])].reverse()
  const trends = journalTrends(history, age, unit, today)
  const coach = snapshot?.answers.gender === 'Masculino' ? 'Leo' : 'Sofía'
  return (
    <section aria-label="Peso y medidas">
      <h2>Peso y medidas</h2>
      <small>Solo en este dispositivo. Usa datos ficticios. Puedes cambiar la unidad en Mi perfil.</small>
      {!journal && !error && <p>Consultando registros…</p>}
      {!dialog && error && <p role="alert">{error}</p>}
      {!journal && error && <button type="button" className="row" onClick={() => {
        fail('')
        reload(value => value + 1)
      }}>Volver a intentar</button>}
      {notice && <p role="status">{notice}</p>}
      {notice === 'Registro guardado.' && trends.length > 0 && <p>
        <strong>{coach} · </strong>{coachSummary(history, age, unit, today, 'all')}
      </p>}
      {journal && <>
        <button type="button" className="large secondary" disabled={busy}
          onClick={() => show({ mode: 'edit', unit })}>Registrar peso y medidas</button>
        {snapshot?.profile.id === profileId && <ProgressTimeline snapshot={snapshot} journal={journal} unit={unit} />}
        {!history.length && <p>Aún no tienes registros.</p>}
        {age >= 18 && history.length > 0 && <>
          <TrendChart records={history} unit={unit} today={today} names={names} />
          <h3>Tendencias</h3>
          {!trends.length && <p>Hace falta otro registro del mismo dato en una fecha distinta.</p>}
          {trends.map(({ metric, period, change }) => (
            <p key={metric + period}>
              <b>{names[metric]} · {periods[period]}</b><br />
              {change.direction}
              {change.delta !== 0 && ' ' + amount(Math.abs(change.delta)) + (metric === 'weight' ? ' ' + unit : ' cm')}
              {' · '}{formatDate(change.from)} – {formatDate(change.to)}
            </p>
          ))}
        </>}
        {history.length > 0 && <details>
          <summary className="row">Historial de peso y medidas ({history.length})</summary>
          {history.map(record => (
            <section key={record.date} aria-label={formatDate(record.date)}>
              <h3>{formatDate(record.date)}</h3>
              {age >= 18 && record.adult && <p>{summary(record, unit)}</p>}
              <div className="tools">
                <button type="button" disabled={busy} onClick={() => show({ mode: 'edit', record, unit })}>
                  {age >= 18 && record.adult ? 'Editar' : 'Ver y editar'}
                </button>
                <button type="button" disabled={busy} onClick={() => show({ mode: 'remove', record })}>
                  Eliminar
                </button>
              </div>
            </section>
          ))}
        </details>}
      </>}
      {dialog && <Modal
        title={dialog.mode === 'remove' ? 'Eliminar registro' : dialog.record ? 'Editar registro' : 'Registrar peso y medidas'}
        close={() => show()}
      >
        <form onSubmit={submit} autoComplete="off">
          {dialog.mode === 'remove'
            ? <p>¿Quieres eliminar todo el registro del {formatDate(dialog.record.date)}? Esta acción es definitiva.</p>
            : <>
              <p>Completa al menos un campo con datos ficticios.</p>
              <label>Fecha
                <input type="date" name="date" required max={today} defaultValue={dialog.record?.date ?? today} />
              </label>
              <label>Peso ({dialog.unit})
                <input type="number" inputMode="decimal" name="weight" min="0" step="any"
                  defaultValue={editWeight(dialog.record, dialog.unit)} />
              </label>
              {parts.map(part => <label key={part}>{names[part]} (cm)
                <input type="number" inputMode="decimal" name={part} min="0" step="any"
                  defaultValue={dialog.record?.measures?.[part] ?? ''} />
              </label>)}
            </>}
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="large primary" disabled={busy}>
            {dialog.mode === 'remove' ? 'Confirmar eliminación' : 'Guardar registro'}
          </button>
          <button type="button" className="large secondary" disabled={busy} onClick={() => show()}>Cancelar</button>
        </form>
      </Modal>}
    </section>
  )
}
