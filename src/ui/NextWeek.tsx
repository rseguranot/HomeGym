import { mealRows, useMeals } from './FoodScreen'
import { useMemo, useState } from 'react'
import type { Answers, Snapshot, Action, Plan } from '../contracts'
import { nextWeek } from '../domain/next-week'
import type { DemoSnapshot, WeekChange } from '../data/planner'
import Questionnaire from './questionnaire/Questionnaire'
import { Modal, label } from './Shared'
import { useTrainingWeek, trainingLine } from './weekSummary'

function Archive({ plan }: { plan: Plan }) {
  const { summary, error } = useTrainingWeek(plan)
  return <details>
    <summary className="row">Semana del {label(plan.monday)} de {plan.monday.slice(0, 4)}</summary>
    <p>{error || (summary ? trainingLine(summary) : 'Consultando sesiones…')}</p>
    {plan.days.map(day => <p key={day.date}>{label(day.date)} · {day.workout?.title ?? 'Descanso'}</p>)}
  </details>
}

export function NextWeek({ snapshot, apply, busy }: {
  snapshot: DemoSnapshot; apply: (action: WeekChange) => Promise<void>; busy: boolean
}) {
  const [plan, show] = useState<Plan>()
  const [edit, change] = useState<Snapshot>()
  const [answers, save] = useState(snapshot.answers)
  const [error, fail] = useState('')
  const proposed = useMemo(() => plan
    ? { ...snapshot, active: plan, answers, revision: plan.revision }
    : undefined, [plan, snapshot, answers])
  function preview(values: Partial<Answers>) {
    fail('')
    const next = nextWeek({ ...snapshot, answers: values })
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
      {edit ? <Questionnaire snapshot={edit} onAction={update} busy={busy} onExit={() => change(undefined)} /> : <>
        <h3>Del {label(plan.monday)} al {label(plan.days[6].date)}</h3>
        <p>{plan.reason}</p>
        <ReviewedWeek proposed={proposed} busy={busy} activate={() => {
          void apply({ type: 'advanceWeek', monday: plan.monday, answers: answers as Answers })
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

function ReviewedWeek({ proposed, busy, activate, edit }: {
  proposed: Snapshot; busy: boolean; activate: () => void; edit: () => void
}) {
  const { food, error, refresh } = useMeals(proposed)
  const plan = proposed.active!
  return <>
        {error && <><p role="alert">{error}</p><button className="row" onClick={refresh}>Reintentar menú</button></>}
        {!food && !error && <p role="status">Revisando tus preferencias de alimentación…</p>}
        {plan.days.map(day => <details key={day.date}>
          <summary className="row">{label(day.date)} · {day.workout ? day.workout.time + ' · ' + day.workout.title : 'Descanso'}</summary>
          {food && mealRows(food, day.date)?.map(meal => <p key={meal.slot}>{meal.slot} · {meal.title}</p>)}
        </details>)}
        <button className="row" disabled={busy} onClick={edit}>
          Revisar mis respuestas
        </button>
        <p>Al activar, esta semana pasará al historial y la nueva se abrirá ahora. Cierra esta ventana para conservar el plan actual.</p>
        <button className="large primary" disabled={busy || !food} onClick={activate}>Activar próxima semana</button>
  </>
}
