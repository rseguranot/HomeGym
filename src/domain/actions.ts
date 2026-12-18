import { changeBreak, withBreaks } from './breaks'
import type { Action, Meal, Plan, Snapshot } from '../contracts'
import { mealAlternatives } from './menu'
import { generatePlan } from './plan'
import { PlannerError, saveAnswers, validateTime } from './questionnaire'

function findMeal(plan: Plan, id: string) {
  return plan.days.flatMap(day => day.meals).find(meal => meal.id === id)
}

export function alternatives(snapshot: Snapshot, meal: Meal): Meal[] {
  const { draft, answers: { diet, allergies, dislikedFoods } } = snapshot
  if (!draft || draft.profileId !== snapshot.profile.id || !diet || !allergies) return []
  const current = findMeal(draft, meal.id)
  return current ? mealAlternatives({ diet, allergies, dislikedFoods }, current) : []
}

type Adjustment = Extract<Action, { type: 'reschedule' | 'replace' }>

function adjust(snapshot: Snapshot, plan: Plan, action: Adjustment): Plan {
  if (action.type === 'reschedule') {
    validateTime(action.time)
    const session = plan.days.find(day => day.workout?.id === action.workoutId)?.workout
    if (!session) throw new PlannerError('La sesión no pertenece a este borrador.')
    if (session.time === action.time) return plan
    const days = plan.days.map(day => day.workout === session
      ? { ...day, workout: { ...session, time: action.time } }
      : day)
    return { ...plan, days }
  }
  const meal = findMeal(plan, action.mealId)
  if (!meal) throw new PlannerError('La comida no pertenece a este borrador.')
  if (meal.title === action.title) return plan
  const replacement = alternatives(snapshot, meal).find(option => option.title === action.title)
  if (!replacement) throw new PlannerError('Elige una alternativa compatible de la lista.')
  const days = plan.days.map(day => day.meals.includes(meal)
    ? { ...day, meals: day.meals.map(item => item === meal ? replacement : item) }
    : day)
  return { ...plan, days }
}

// El estado proviene de IndexedDB. Del cliente solo se toma la revisión que vio.
export function transition(state: Snapshot, expected: number, action: Action, today?: Date): Snapshot {
  const { draft, active } = state
  if (action.type === 'accept' && active && (expected === active.revision || expected === state.revision)) {
    return state
  }
  if (expected !== state.revision) {
    throw new PlannerError('La información cambió en otra pestaña. Recarga para revisar la última versión.')
  }
  if (action.type === 'trainingBreak') return changeBreak(state, action)
  if (active) throw new PlannerError('Este plan ya está activo y no admite ajustes de borrador.')
  const revision = state.revision + 1
  if (action.type === 'save' || action.type === 'generate') {
    if (draft) throw new PlannerError('Ya tienes un borrador. Revisa los cambios antes de aceptarlo.')
    if (action.type === 'save') {
      const answers = saveAnswers(state.answers, action.answers, action.step, action.clearMeasurement)
      return { ...state, answers, step: action.step, revision }
    }
    const plan = generatePlan(state.profile.id, action.answers, revision, today)
    return { ...state, answers: action.answers, revision, draft: plan }
  }
  if (!draft) throw new PlannerError('Completa el cuestionario para obtener un borrador.')
  if (action.type === 'accept') {
    // Se conserva la revisión del plan visto para reconocer reintentos de aceptación.
    const next = { ...state, revision, active: withBreaks(draft, state.trainingBreaks) }
    delete next.draft
    return next
  }
  const adjusted = adjust(state, draft, action)
  if (adjusted === draft) return state
  return { ...state, revision, draft: { ...adjusted, revision } }
}
