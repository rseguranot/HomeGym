import { mealRows, useMeals } from './FoodScreen'
import { useEffect, useMemo, useState } from 'react'
import type { Answers, Snapshot, Action, Plan } from '../contracts'
import type { WeeklyFeedback } from '../contracts/workout'
import type { AccountView, AccountCommand, AccountResult } from '../contracts/accounts'
import { weeklyReview } from '../training/weekly-review'
import { sessionSummary } from '../training'
import { ListenWeek } from './ListenWeek'
import { nextWeek } from '../domain/next-week'
import type { DemoSnapshot, WeekChange } from '../data/planner'
import Questionnaire from './questionnaire/Questionnaire'
import { Modal, label } from './Shared'
import { useTrainingWeek, trainingLine } from './weekSummary'

function Archive({ plan }: { plan: Plan }) {
  const { summary, sessions, error } = useTrainingWeek(plan)
  return <details>
    <summary className="row">Semana del {label(plan.monday)} de {plan.monday.slice(0, 4)}</summary>
    <p>{error || (summary ? trainingLine(summary) : 'Consultando sesiones…')}</p>
    {plan.days.map(day => {
      const routine = day.workout ?? day.pausedWorkout
      const saved = sessions?.find(s => s.plan.workoutId === routine?.id)
      const result = saved?.mode.type === 'finished' && sessionSummary(saved)
      return <p key={day.date}>{label(day.date)} · {result ? routine?.title : day.workout?.title ?? 'Descanso'}
        {result ? result.complete ? ' · Completado' : ' · Parcial' : ''}</p>
    })}
  </details>
}

type Remote = (command: AccountCommand) => Promise<AccountResult>

export function NextWeek({ snapshot, account, apply, busy, remote }: {
  remote?: Remote
  account?: AccountView
  snapshot: DemoSnapshot; apply: (action: WeekChange) => Promise<void>; busy: boolean
}) {
  const [plan, show] = useState<Plan>()
  const [edit, change] = useState<Snapshot>()
  const [weekMinutes, adjust] = useState<number>()
  const [answers, save] = useState(snapshot.answers)
  const [error, fail] = useState('')
  const proposed = useMemo(() => plan
    ? { ...snapshot, active: plan, answers, revision: plan.revision }
    : undefined, [plan, snapshot, answers])
  function preview(values: Partial<Answers>, minutes?: number) {
    fail('')
    const next = nextWeek({ ...snapshot, answers: minutes === undefined ? values : { ...values, minutes } })
    adjust(minutes)
    save(values)
    show(next)
    change(undefined)
  }
  async function update(action: Action) {
    if (action.type === 'save' && edit) {
      change({ ...edit, answers: action.answers, step: action.step, revision: edit.revision + 1 })
    } else if (action.type === 'generate') preview(action.answers)
  }
  function close() {
    adjust(undefined)
    show(undefined)
    change(undefined)
    save(snapshot.answers)
    fail('')
  }
  return <>
    <button className="row" disabled={busy} onClick={() => {
      try { preview(snapshot.answers) }
      catch (e) { fail(e instanceof Error ? e.message : 'Revisa tu perfil.') }
    }}>Preparar próxima semana</button>
    {!plan && error && <p role="alert">{error}</p>}
    {plan && proposed && <Modal title="Próxima semana" close={close}>
      {edit ? <Questionnaire snapshot={edit} lockAge={!!account} accountUnit={account ? account.weightUnit ?? 'lb' : undefined}
        onAction={update} busy={busy} onExit={() => change(undefined)} /> : <>
        <h3>Del {label(plan.monday)} al {label(plan.days[6].date)}</h3>
        {plan.days.some(day => day.workout) ? <WeekAdvice current={snapshot.active!} remote={account ? remote : undefined} proposal={plan} usual={answers.minutes!} selected={weekMinutes}
          enabled={!busy} choose={minutes => {
            try { preview(answers, minutes) }
            catch { fail('No se pudo ajustar la duración. Conservamos la propuesta anterior.') }
          }} /> : <p>La próxima semana queda libre de entrenamientos. Conservamos las comidas y tus preferencias.</p>}
        <ReviewedWeek proposed={proposed} account={account} busy={busy} activate={() => {
          void apply({ type: 'advanceWeek', monday: plan.monday, answers: answers as Answers,
            ...(weekMinutes !== undefined && { weekMinutes }) })
            .catch(() => fail('No se pudo activar la semana. Recarga y revisa tu plan.'))
        }} edit={() => change({ ...snapshot, answers, step: 0 })} />
        {error && <p role="alert">{error}</p>}
      </>}
    </Modal>}
    {snapshot.history?.length ? <details>
      <summary className="row">Semanas anteriores</summary>
      {snapshot.history.slice().reverse().filter(item => item.profileId === snapshot.profile.id)
        .map(item => <Archive key={item.monday} plan={item} />)}
    </details> : null}
  </>
}

export function useWeeklyFeedback(current: Plan, remote?: Remote) {
  const [result, set] = useState<{ plan: Plan; request: Remote; rows?: WeeklyFeedback[] }>()
  useEffect(() => {
    if (!remote) return
    let mounted = true
    const state = { plan: current, request: remote }
    void remote({ type: 'weeklyFeedback' }).then(({ view, weeklyFeedback }) => {
      const saved = view.snapshot
      if (view.status !== 'active' || saved?.profile.id !== current.profileId ||
          saved.active?.monday !== current.monday || saved.active.revision !== current.revision ||
          !Array.isArray(weeklyFeedback)) throw new Error('El plan cambió.')
      if (mounted) set({ ...state, rows: weeklyFeedback })
    }).catch(() => { if (mounted) set(state) })
    return () => { mounted = false }
  }, [current, remote])
  if (!remote) return []
  if (result?.plan !== current || result.request !== remote) return undefined
  return result.rows ?? null
}

function WeekAdvice({ current, proposal, usual, selected, enabled, choose, remote }: {
  remote?: Remote
  current: Plan; proposal: Plan; usual: number; selected?: number; enabled: boolean; choose: (minutes?: number) => void
}) {
  const { sessions, error } = useTrainingWeek(current)
  const synced = useWeeklyFeedback(current, remote)
  const count = proposal.days.filter(day => day.workout).length
  const reason = proposal.days.some(day => day.pausedWorkout)
    ? 'Con tus descansos programados, ' + (count === 1 ? 'queda una sesión' : 'quedan ' + count + ' sesiones') +
      ' de ' + (selected ?? usual) + ' minutos. El menú sigue disponible todos los días.'
    : proposal.reason
  if (error && (!remote || synced === null)) return <><p>{error} Puedes revisar el plan habitual.</p><p>{reason}</p></>
  if ((!sessions && !error) || synced === undefined) return <><p>Revisando tus sesiones…</p><p>{reason}</p></>
  const { message, suggested } = weeklyReview(current, sessions ?? [], usual, synced ?? [])
  const advice = selected === undefined ? message :
    'Al activar, entrenarás ' + selected + ' minutos por sesión. Después volverás a tus ' + usual + ' minutos habituales.'
  const spoken = advice + ' ' + reason
  return <>
    {synced === null && <p role="alert">No pudimos verificar las sesiones de tu cuenta. Solo usamos las de este dispositivo.</p>}
    {error && <p role="alert">Solo pudimos revisar las sesiones sincronizadas.</p>}
    <p>{advice}</p>
    <ListenWeek key={spoken} text={spoken} />
    {suggested !== undefined && enabled && <>
      <p>El ajuste solo aplica a la semana que estás preparando. Tus días y horas se mantienen.</p>
      <button type="button" className="row" onClick={() => choose(selected === undefined ? suggested : undefined)}>
        {selected === undefined ? 'Probar ' + suggested + ' minutos esta semana' : 'Volver a ' + usual + ' minutos'}
      </button>
    </>}
    <p aria-live="polite">{reason}</p>
  </>
}

function ReviewedWeek({ proposed, account, busy, activate, edit }: {
  account?: AccountView
  proposed: Snapshot; busy: boolean; activate: () => void; edit: () => void
}) {
  const review = useMemo(() => account && { ...account, snapshot: proposed }, [account, proposed])
  const { food, error, refresh } = useMeals(proposed, review)
  const plan = proposed.active!
  return <>
        {error && <><p role="alert">{error}</p><button className="row" onClick={refresh}>Reintentar menú</button></>}
        {!food && !error && <p role="status">Revisando tus preferencias de alimentación…</p>}
        {plan.days.map(day => <details key={day.date}>
          <summary className="row">{label(day.date)} · {day.workout ? day.workout.time + ' · ' + day.workout.minutes + ' min · ' + day.workout.title : 'Descanso'}</summary>
          {food && mealRows(food, day.date)?.map(meal => <p key={meal.slot}>{meal.slot} · {meal.title}</p>)}
        </details>)}
        <button className="row" disabled={busy} onClick={edit}>
          Revisar mis respuestas
        </button>
        <p>Al activar, esta semana pasará al historial y la nueva se abrirá ahora. Cierra esta ventana para conservar el plan actual.</p>
        {account && <p>Los acuerdos de cocina compartida que te incluyen terminarán al cambiar de semana. Podrás volver a compartir cuando coincidan los menús del hogar.</p>}
        <button className="large primary" disabled={busy || !food} onClick={activate}>Activar próxima semana</button>
  </>
}
