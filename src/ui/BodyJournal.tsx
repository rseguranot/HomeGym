import { ProgressTimeline } from './ProgressTimeline'
import { coachSummary } from '../progress/coach-summary'
import { AccountRejection, type AccountCommand, type AccountResult } from '../contracts/accounts'
import type { DemoSnapshot } from '../data/planner'
import { TrendChart } from './TrendChart'
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { parts } from '../progress/core'
import {
  displayWeight, JournalConflict, journalTrends, readJournal, readUnit, removeJournal, saveJournal,
  unitEvent, type Journal, type JournalDay, type JournalRecord,
} from '../progress/journal'
import type { BodyPart, WeightUnit } from '../progress'
import { iso, local, Modal } from './Shared'
import { onPageResume } from './page-resume'

type Props = {
  accountUnit?: WeightUnit
  profileId: string
  age: number
  snapshot?: DemoSnapshot
  remote?: (cmd: AccountCommand, signal?: AbortSignal) => Promise<AccountResult>
}
type Dialog = { revision: number } & (
  | { mode: 'edit'; unit: WeightUnit; record?: JournalRecord }
  | { mode: 'remove'; record: JournalRecord }
)

const names: Record<BodyPart | 'weight', string> = {
  weight: 'Peso', waist: 'Cintura', abdomen: 'Abdomen', chest: 'Pecho', arms: 'Brazos', legs: 'Piernas',
}
const periods = { week: 'Esta semana', month: 'Este mes', last: 'Últimos dos registros' }
const formatDate = (day: string) => local(day).toLocaleDateString('es-DO', {
  day: 'numeric', month: 'short', year: 'numeric',
})
const number = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2, useGrouping: false })
const amount = (value: number) => value > 0 && value < 0.01 ? 'menos de 0.01' : number.format(value)
// El servidor usa la fecha de República Dominicana para validar los registros de cuenta.
const accountDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
})

class JournalUnavailable extends Error {}

function accountJournal({ view, journal }: AccountResult, profileId: string): Journal {
  if (view?.status !== 'active' || view.snapshot?.profile?.id !== profileId ||
      !journal || !Number.isSafeInteger(journal.revision) || journal.revision < 0 || !Array.isArray(journal.records)) {
    throw new JournalUnavailable()
  }
  return journal
}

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

export function BodyJournal(props: Props) {
  const { profileId, age, remote } = props
  if (!profileId.trim() || !Number.isInteger(age) || age < 15 || age > 110) return null
  if (remote && props.snapshot && props.snapshot.profile.id !== profileId) return null
  return <ProfileJournal key={JSON.stringify([profileId, age, !!remote])} {...props} />
}

function ProfileJournal({ profileId, age, snapshot, remote, accountUnit }: Props) {
  const unit = useSyncExternalStore(subscribeUnit, () => remote ? accountUnit ?? 'lb' : readUnit(profileId), () => 'lb' as const)
  const [journal, setJournal] = useState<Journal>()
  const [dialog, open] = useState<Dialog>()
  const [error, fail] = useState('')
  const [notice, notify] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, reload] = useState(0)
  const reading = useRef<AbortController>(undefined)
  const writing = useRef(false)
  const today = remote ? accountDate.format(new Date()) : iso(new Date())
  const loadError = remote ? 'No se pudo abrir la bitácora de tu cuenta.' : 'No se pudo abrir la bitácora de este dispositivo.'

  // Una nueva referencia de la función de envío no debe iniciar otra lectura de la misma cuenta.
  const load = useEffectEvent(async (signal: AbortSignal) => remote
    ? accountJournal(await remote({ type: 'readJournal' }, signal), profileId)
    : readJournal(profileId))
  useEffect(() => {
    const refresh = () => {
      if (writing.current || reading.current) return
      const controller = new AbortController()
      reading.current = controller
      const { signal } = controller
      void load(signal).then(next => {
        if (signal.aborted) return
        setJournal(current => current && current.revision >= next.revision ? current : next)
        fail(current => current === loadError ? '' : current)
      }).catch((cause: unknown) => {
        if (signal.aborted) return
        if (cause instanceof JournalUnavailable ||
            (cause instanceof AccountRejection && (cause.status === 401 || cause.status === 403))) {
          open(undefined)
          setJournal(undefined)
        }
        notify('')
        fail(current => current || loadError)
      }).finally(() => { if (reading.current === controller) reading.current = undefined })
    }
    refresh()
    const stop = remote ? onPageResume(() => { if (!document.hidden) refresh() }) : undefined
    return () => {
      reading.current?.abort()
      reading.current = undefined
      stop?.()
    }
  }, [profileId, attempt, loadError, !!remote])

  function show(next?: Dialog) {
    fail('')
    notify('')
    open(next)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!journal || !dialog || writing.current) return
    writing.current = true
    reading.current?.abort()
    reading.current = undefined
    setBusy(true)
    fail('')
    try {
      const revision = dialog.revision
      const command = dialog.mode === 'remove'
        ? { type: 'removeJournal', revision, date: dialog.record.date } as const
        : { type: 'saveJournal', revision, day: values(event.currentTarget, dialog),
          originalDate: dialog.record?.date } as const
      let next: Journal
      if (remote) {
        next = accountJournal(await remote(command), profileId)
      } else {
        next = command.type === 'removeJournal'
          ? await removeJournal(profileId, revision, command.date)
          : await saveJournal(profileId, revision, command.day, age, iso(new Date()), command.originalDate)
      }
      window.dispatchEvent(new Event(remote ? 'homegym:account-journal' : 'homegym:journal'))
      setJournal(next)
      open(undefined)
      notify(dialog.mode === 'remove' ? 'Registro eliminado.' : 'Registro guardado.')
    } catch (cause) {
      const status = remote && cause && typeof cause === 'object' && 'status' in cause ? cause.status : undefined
      if (cause instanceof JournalConflict || status === 409) {
        open(undefined)
        setJournal(undefined)
        reload(value => value + 1)
        notify(remote ? 'La bitácora cambió. Revisa el historial actualizado antes de volver a editar.'
          : 'La bitácora cambió en otra pestaña. Revisa el historial antes de volver a editar.')
      } else if (cause instanceof JournalUnavailable || status === 401 || status === 403) {
        open(undefined)
        setJournal(undefined)
        fail(loadError)
      } else if (remote) {
        fail(cause instanceof AccountRejection && (status === 400 || status === 413)
          ? cause.message : 'No se pudo confirmar el cambio en tu cuenta. Inténtalo de nuevo.')
      } else {
        fail(cause instanceof Error && !(cause instanceof DOMException)
          ? cause.message : 'No se pudo guardar el cambio en este dispositivo.')
      }
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  const history = [...(journal?.records ?? [])].reverse()
  const trends = journalTrends(history, age, unit, today)
  const own = snapshot?.profile.id === profileId ? snapshot : undefined
  const coach = own?.answers.gender === 'Masculino' ? 'Leo' : 'Sofía'
  return (
    <section aria-label="Peso y medidas">
      <h2>Peso y medidas</h2>
      <small>{remote ? 'Bitácora privada de tu cuenta. Usa datos ficticios.'
        : 'Solo en este dispositivo. Usa datos ficticios. Puedes cambiar la unidad en Mi perfil.'}</small>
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
          onClick={() => show({ mode: 'edit', unit, revision: journal.revision })}>Registrar peso y medidas</button>
        {own && <ProgressTimeline snapshot={own} journal={journal} unit={unit} remote={remote} />}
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
                <button type="button" disabled={busy} onClick={() => show({ mode: 'edit', record, unit, revision: journal.revision })}>
                  {age >= 18 && record.adult ? 'Editar' : 'Ver y editar'}
                </button>
                <button type="button" disabled={busy} onClick={() => show({ mode: 'remove', record, revision: journal.revision })}>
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
