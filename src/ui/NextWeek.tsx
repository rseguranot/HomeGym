import { displayTime } from '../domain/display-time'
import { mealRows, useMeals } from './FoodScreen'
import { ShoppingPreview } from './FoodShopping'
import { useMemo, useState } from 'react'
import type { Answers, Snapshot, Action, Plan } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import { weeklyReview } from '../training/weekly-review'
import { sessionSummary } from '../training'
import { ListenWeek } from './ListenWeek'
import { nextWeek } from '../domain/next-week'
import type { DemoSnapshot, WeekChange } from '../data/planner'
import type { FoodState } from '../integration/food'
import Questionnaire from './questionnaire/Questionnaire'
import { Modal, label } from './Shared'
import { useTrainingWeek, trainingLine, useWeeklyFeedback, type Remote } from './weekSummary'

type Adjustment = number | 'gentle'
const gentleLabel = 'Más descanso · 24 s de ejercicio y 36 s de descanso'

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

export function NextWeek({ snapshot, account, apply, busy, remote, food }: {
  remote?: Remote
  account?: AccountView
  food?: FoodState
  snapshot: DemoSnapshot; apply: (action: WeekChange) => Promise<void>; busy: boolean
}) {
  const [plan, show] = useState<Plan>()
  const [edit, change] = useState<Snapshot>()
  const [adjustment, adjust] = useState<Adjustment>()
  const [answers, save] = useState(snapshot.answers)
  const [error, fail] = useState('')
  const proposed = useMemo(() => plan
    ? { ...snapshot, active: plan, answers, revision: plan.revision }
    : undefined, [plan, snapshot, answers])
  function preview(values: Partial<Answers>, choice?: Adjustment) {
    fail('')
    const next = nextWeek({
      ...snapshot, answers: typeof choice === 'number' ? { ...values, minutes: choice } : values,
    }, choice === 'gentle' ? true : undefined)
    adjust(choice)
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
        {plan.days.some(day => day.workout) ? <WeekAdvice current={snapshot.active!} remote={account ? remote : undefined} proposal={plan} usual={answers.minutes!} selected={adjustment}
          enabled={!busy} choose={choice => {
            try { preview(answers, choice) }
            catch { fail('No se pudo ajustar la semana. Conservamos la propuesta anterior.') }
          }} /> : <p>La próxima semana queda libre de entrenamientos. Conservamos las comidas y tus preferencias.</p>}
        <ReviewedWeek proposed={proposed} account={account} remote={remote} currentFood={food} busy={busy} activate={() => {
          void apply({ type: 'advanceWeek', monday: plan.monday, answers: answers as Answers,
            ...(adjustment === 'gentle' ? { weekGentle: true } : { weekMinutes: adjustment }) })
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

function WeekAdvice({ current, proposal, usual, selected, enabled, choose, remote }: {
  remote?: Remote
  current: Plan; proposal: Plan; usual: number; selected?: Adjustment; enabled: boolean; choose: (choice?: Adjustment) => void
}) {
  const { sessions, error } = useTrainingWeek(current)
  const synced = useWeeklyFeedback(current, remote)
  const count = proposal.days.filter(day => day.workout).length
  const reason = proposal.days.some(day => day.pausedWorkout)
    ? 'Con tus descansos programados, ' + (count === 1 ? 'queda una sesión' : 'quedan ' + count + ' sesiones') +
      ' de ' + (typeof selected === 'number' ? selected : usual) + ' minutos. El menú sigue disponible todos los días.'
    : proposal.reason
  if (error && (!remote || synced === null)) return <><p>{error} Puedes revisar el plan habitual.</p><p>{reason}</p></>
  if ((!sessions && !error) || synced === undefined) return <><p>Revisando tus sesiones…</p><p>{reason}</p></>
  const { message, suggested, gentle } = weeklyReview(current, sessions ?? [], usual, synced ?? [])
  const option = gentle ? 'gentle' : suggested
  const advice = selected === undefined ? message : selected === 'gentle'
    ? gentleLabel + '. Mantienes tus ' + usual + ' minutos por sesión.' :
    'Al activar, entrenarás ' + selected + ' minutos por sesión. Después volverás a tus ' + usual + ' minutos habituales.'
  const spoken = advice + ' ' + reason
  return <>
    {synced === null && <p role="alert">No pudimos verificar las sesiones de tu cuenta. Solo usamos las de este dispositivo.</p>}
    {error && <p role="alert">Solo pudimos revisar las sesiones sincronizadas.</p>}
    <p>{advice}</p>
    <ListenWeek key={spoken} text={spoken} />
    {(option !== undefined || selected !== undefined) && enabled && <>
      <p>El ajuste solo aplica a la semana que estás preparando. Tus días y horas se mantienen.</p>
      <button type="button" className="row" onClick={() => choose(selected === undefined ? option : undefined)}>
        {selected === 'gentle' ? 'Volver al ritmo habitual'
          : selected !== undefined ? 'Volver a ' + usual + ' minutos'
          : gentle ? 'Probar más descanso' : 'Probar ' + suggested + ' minutos esta semana'}
      </button>
    </>}
    <p aria-live="polite">{reason}</p>
  </>
}

function ReviewedWeek({ proposed, account, remote, currentFood, busy, activate, edit }: {
  account?: AccountView
  remote?: Remote
  currentFood?: FoodState
  proposed: Snapshot; busy: boolean; activate: () => void; edit: () => void
}) {
  const review = useMemo(() => account && { ...account, snapshot: proposed }, [account, proposed])
  const { food, error, refresh } = useMeals(proposed, review, true, remote)
  const shopping = useMemo(() => {
    if (currentFood?.status !== 'ready' || !food) return undefined
    try {
      const source = review ? { mode: 'account' as const, view: review } : { mode: 'demo' as const, snapshot: proposed }
      return currentFood.proposedWeekPurchases(source, food.plan.exclusions).general
    } catch {
      return null
    }
  }, [currentFood, food, proposed, review])
  const plan = proposed.active!
  return <>
        {error && <><p role="alert">{error}</p><button className="row" onClick={refresh}>Reintentar menú</button></>}
        {!food && !error && <p role="status">Revisando tus preferencias de alimentación…</p>}
        {plan.days.map(day => <details key={day.date}>
          <summary className="row">{label(day.date)} · {day.workout ? displayTime(day.workout.time) + ' · ' + day.workout.minutes + ' min · ' + day.workout.title : 'Descanso'}</summary>
          {food && mealRows(food, day.date)?.map(meal => <p key={meal.slot}>{meal.slot} · {meal.title}</p>)}
        </details>)}
        {shopping && <ShoppingPreview items={shopping} />}
        {shopping === null && <p role="status">No se pudieron calcular las compras de la propuesta. Intenta abrir la vista previa de nuevo.</p>}
        {currentFood?.status === 'review' && <p>Confirma tus porciones en Alimentación para calcular las compras previstas.</p>}
        <button className="row" disabled={busy} onClick={edit}>
          Revisar mis respuestas
        </button>
        <p>Al activar, esta semana pasará al historial y la nueva se abrirá ahora. Cierra esta ventana para conservar el plan actual.</p>
        {account && <p>Los acuerdos de cocina compartida que te incluyen terminarán al cambiar de semana. Podrás volver a compartir cuando coincidan los menús del hogar.</p>}
        <button className="large primary" disabled={busy || !food} onClick={activate}>Activar próxima semana</button>
  </>
}
