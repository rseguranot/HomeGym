import { routineRequest } from '../coach/routine-request'
import { prepareWorkout } from '../integration/prepare'
import { trainingStore, type Today } from '../training'
import type { Snapshot } from '../contracts'
import { dateLabel } from '../coach/plan-date'
import { MemoryPanel } from './MemoryPanel'
import { useDemoMemory } from './useDemoMemory'
import { CoachReply } from './CoachReply'
import { useEffect, useState } from 'react'
import { requestedDate } from '../coach/plan-date'
import { dailyProgress, restAnswer, workoutAnswer } from '../coach/workout-answer'
import { shoppingAnswer } from '../coach/shopping-answer'
import { menuAnswer } from '../coach/menu-answer'
import type { Plan, TrainingBreak } from '../contracts'
import { diaryStore } from '../food/diary-store'
import { diaryAnswer } from '../coach/diary-answer'
import { localIntent } from '../coach/local-intent'
import { discomfortReply, journalAnswer, privateMeasurements, projectionAnswer } from '../coach/journal-answer'
import { readJournal, readUnit, unitEvent } from '../progress/journal'
import { foodComment } from '../integration/food-week'
import { weekAnswer } from '../coach/week-answer'
import { foodLine, useTrainingWeek } from './weekSummary'
import { iso } from './Shared'
import type { useMeals } from './FoodScreen'

type Props = { snapshot?: Snapshot; review?: (options: Today) => void; plan: Plan; breaks?: readonly TrainingBreak[]; date: string; meals: ReturnType<typeof useMeals>; age?: number; minutes?: number }

export function LocalCoach({ snapshot, review, plan, breaks, date, meals, age = 0, minutes = 0 }: Props) {
  const { memory, brief, save, busy, issue } = useDemoMemory(plan.profileId)
  const [question, ask] = useState('')
  const [query, submit] = useState({ text: '' })
  const submitted = query.text
  const intent = localIntent(submitted)
  const adult = Number.isInteger(age) && age >= 18 && age <= 110
  const [result, setResult] = useState<{ query: typeof query; profileId: string; reply: string }>()
  const { sessions, summary, error } = useTrainingWeek(plan)

  useEffect(() => {
    if (intent !== 'diary' && (!adult || intent !== 'journal')) return
    const profileId = plan.profileId
    let revision = 0
    async function refresh() {
      const current = ++revision
      setResult(undefined)
      try {
        const reply = intent === 'diary'
          ? diaryAnswer(query.text, await diaryStore.read(profileId), profileId, age, iso(new Date()))
          : journalAnswer(query.text, (await readJournal(profileId)).records, age, readUnit(profileId), iso(new Date()))
        if (revision !== current) return
        setResult({ query, profileId, reply })
      } catch {
        if (revision === current) setResult({ query, profileId, reply: intent === 'diary' ? 'No pude leer tu diario. Intenta consultar de nuevo.' : 'No pude leer tu bitácora. Intenta consultar de nuevo.' })
      }
    }
    void refresh()
    const events = ['homegym:journal', unitEvent, 'focus', 'storage']
    events.forEach(name => window.addEventListener(name, refresh))
    return () => {
      revision++
      events.forEach(name => window.removeEventListener(name, refresh))
    }
  }, [query, adult, age, plan.profileId, intent])

  const [offer, setOffer] = useState<{
    query: typeof query; snapshot: Snapshot; date: string; reply: string; options?: Today
  }>()
  const current = offer && offer.query === query && offer.snapshot === snapshot && offer.date === date ? offer : undefined
  const canReview = Boolean(review)
  const requested = intent !== 'pain' && snapshot && review && routineRequest(submitted)
  useEffect(() => {
    if (!snapshot || !canReview || intent === 'pain') return
    const options = routineRequest(query.text)
    if (!options) return
    const base = { query, snapshot, date }
    if (requestedDate(query.text, plan, iso(new Date()), date) !== date) {
      setOffer({ ...base, reply: 'Selecciona el día de hoy en Inicio o pídeme la rutina sin decir «hoy» para usar el día seleccionado.' })
      return
    }
    const workout = plan.days.find(day => day.date === date)?.workout
    if (!workout) {
      setOffer({ ...base, reply: 'El ' + dateLabel(date) + ' es de descanso. Elige un día de entrenamiento en Inicio y vuelve a pedirme la rutina.' })
      return
    }
    if (options.minutes > workout.minutes) {
      setOffer({ ...base, reply: 'Tienes ' + workout.minutes + ' minutos en el plan. Pídeme una rutina de esa duración o menos.' })
      return
    }
    let active = true
    void trainingStore.read(plan.profileId, workout.id).then(saved => {
      if (!active) return
      if (saved) {
        setOffer({ ...base, reply: 'Ya empezaste esta sesión. Puedes revisarla en Entrenamiento.' })
        return
      }
      try {
        const preview = prepareWorkout(snapshot, plan.profileId, date, options)
        const exercises = new Set(preview.blocks.flatMap(b => b.kind === 'work' || b.kind === 'hold' ? [b.exercise] : []))
        const reply = preview.title + ' · ' + dateLabel(date) + ' · ' + preview.minutes + ' minutos' +
          (options.equipment ? ' sin equipo' : '') + '. ' + [...exercises].join(', ') +
          '. Solo cambia esta sesión si decides empezar.'
        setOffer({ ...base, reply, options })
      } catch {
        setOffer({ ...base, reply: 'No pude preparar esa rutina con tus restricciones y el equipo disponible. Prueba otra zona.' })
      }
    }, () => {
      if (active) setOffer({ ...base, reply: 'No pude verificar tu sesión. Inténtalo de nuevo.' })
    })
    return () => { active = false }
  }, [query, snapshot, date, plan, intent, canReview])

  function answer() {
    if (!submitted) return ''
    if (requested) return current?.reply ?? 'Revisando tu sesión…'
    if (intent === 'projection') return projectionAnswer(age)
    if (intent === 'diary') {
      return result?.query === query && result.profileId === plan.profileId ? result.reply : 'Consultando tu diario…'
    }
    if (intent === 'journal') {
      if (!adult) return privateMeasurements
      return result?.query === query && result.profileId === plan.profileId ? result.reply : 'Consultando tu bitácora…'
    }
    if (intent === 'pain') return discomfortReply
    if (intent === 'help') return 'Puedes pedirme «Quiero piernas 15 minutos sin equipo» para el día seleccionado. Puedes preguntarme «¿Cómo voy esta semana?», «¿Qué me toca hoy?», «¿Qué hay de cena?», «¿Qué me falta comprar?» o «¿Qué comí hoy?».' +
      (adult ? ' También puedes consultar «¿Cómo van mis medidas?».' : '')
    if (intent === 'progress' && dailyProgress(submitted)) {
      if (!sessions) return error ?? 'Consultando tu entrenamiento…'
      return workoutAnswer(plan, requestedDate(submitted, plan, iso(new Date())), sessions, [], { history: true })
    }
    if (intent === 'progress') {
      if (!summary) return error ?? 'Consultando tu semana…'
      const comment = foodComment(plan, meals.food?.status === 'ready' ? meals.food : undefined, iso(new Date()))
      return weekAnswer(plan, summary, foodLine(plan, meals.food, meals.error), minutes, sessions ?? [], [], comment, brief)
    }
    const target = requestedDate(submitted, plan, iso(new Date()), date)
    if (intent === 'shopping') {
      const food = meals.food
      if (!food) return meals.error ? 'No pude leer tu lista.' : 'Consultando tus compras…'
      return shoppingAnswer(submitted, food.plan, food.status === 'ready' ? food.inventory.stock : undefined,
        iso(new Date()), plan.profileId)
    }
    if (intent === 'food') {
      if (!meals.food) return meals.error ? 'No pude leer tu menú.' : 'Consultando el menú…'
      if (meals.food.plan.agenda.profileId !== plan.profileId) return 'No pude verificar tu menú.'
      return menuAnswer(submitted, target, meals.food.plan,
        meals.food.status === 'ready' ? meals.food.diary : undefined)
    }
    if (intent === 'rest') return restAnswer(plan, breaks)
    if (!sessions) return error ?? 'Consultando tu entrenamiento…'
    return workoutAnswer(plan, target, sessions, [], { breaks, brief })
  }

  const reply = answer()
  return <>
    <p className="eyebrow">Demo local · Sin IA</p>
    <form onSubmit={event => {
      event.preventDefault()
      if (question.trim()) submit({ text: question.trim() })
    }}>
      <label>Pregunta sobre tu plan
        <input value={question} onChange={e => ask(e.target.value)} required maxLength={320}
          placeholder="¿Cómo voy esta semana?" />
      </label>
      <button className="large primary" disabled={!question.trim()}>Consultar</button>
    </form>
    <CoachReply reply={reply} />
    {current?.options && review && question.trim() === submitted &&
      <button type="button" className="large secondary" onClick={() => review(current.options!)}>
        Revisar en Entrenamiento
      </button>}
    {issue && <p role="alert">{issue}</p>}
    {memory && <MemoryPanel key={plan.profileId} memory={memory} busy={busy} save={save} />}
  </>
}
