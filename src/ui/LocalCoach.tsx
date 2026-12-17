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
import { discomfortReply, journalAnswer, privateMeasurements } from '../coach/journal-answer'
import { readJournal, readUnit, unitEvent } from '../progress/journal'
import { foodComment } from '../integration/food-week'
import { weekAnswer } from '../coach/week-answer'
import { foodLine, useTrainingWeek } from './weekSummary'
import { iso } from './Shared'
import type { useMeals } from './FoodScreen'

type Props = { plan: Plan; breaks?: readonly TrainingBreak[]; date: string; meals: ReturnType<typeof useMeals>; age?: number; minutes?: number }

export function LocalCoach({ plan, breaks, date, meals, age = 0, minutes = 0 }: Props) {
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

  function answer() {
    if (!submitted) return ''
    if (intent === 'diary') {
      return result?.query === query && result.profileId === plan.profileId ? result.reply : 'Consultando tu diario…'
    }
    if (intent === 'journal') {
      if (!adult) return privateMeasurements
      return result?.query === query && result.profileId === plan.profileId ? result.reply : 'Consultando tu bitácora…'
    }
    if (intent === 'pain') return discomfortReply
    if (intent === 'help') return 'Puedes preguntarme «¿Cómo voy esta semana?», «¿Qué me toca hoy?», «¿Qué hay de cena?», «¿Qué me falta comprar?» o «¿Qué comí hoy?».' +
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
    {issue && <p role="alert">{issue}</p>}
    {memory && <MemoryPanel key={plan.profileId} memory={memory} busy={busy} save={save} />}
  </>
}
