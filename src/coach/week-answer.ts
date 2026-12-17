import type { Plan } from '../contracts'
import type { WeeklyResult } from '../contracts/workout'
import type { FoodDiary } from '../food/diary'
import type { Session } from '../training/session'
import { combinedWeek } from '../progress/local-week'
import { weeklyReview } from '../training/weekly-review'

type Summary = ReturnType<typeof combinedWeek>['summary']

export function trainingLine({ completed, planned }: Summary) {
  if (!planned) return 'Semana sin entrenamientos previstos'
  return completed + ' de ' + planned + (planned === 1 ? ' sesión completada' : ' sesiones completadas')
}

// Una comida adicional en el mismo turno no aumenta el cumplimiento del plan.
export function diaryLine(plan: Plan, diary: FoodDiary) {
  if (diary.profileId !== plan.profileId || diary.entries.some(row => row.profileId !== plan.profileId))
    return 'No se pudo verificar el registro de comidas de esta semana'
  const planned = new Set(plan.days.flatMap(day => day.meals.map(meal => day.date + '/' + meal.slot)))
  const recorded = new Set(diary.entries.map(row => row.date + '/' + row.slot).filter(key => planned.has(key)))
  return recorded.size + ' de ' + planned.size + ' comidas registradas'
}

export function weekAnswer(plan: Plan, summary: Summary, meals: string, minutes: number,
  sessions: readonly Session[], synced: readonly WeeklyResult[], comment = '', brief = false) {
  const { partial, remaining, reps, activeMs } = summary
  const seconds = Math.floor(activeMs / 1000)
  const open = remaining - partial
  const lines = [trainingLine(summary)]
  if (partial) lines.push(partial === 1 ? '1 sesión parcial' : partial + ' parciales')
  if (brief) return lines.join(', ') + '. ' + meals.replace(/\.$/, '') + '.'
  if (open) lines.push(open === 1 ? '1 sesión sin cierre' : open + ' sesiones sin cierre')
  if (summary.completed || partial) {
    lines.push(Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s con descansos y ' +
      reps + (reps === 1 ? ' repetición' : ' repeticiones'))
  }
  const review = weeklyReview(plan, sessions, minutes, synced)
  const advice = review.suggested || review.gentle ? review.message : summary.feedback
  return 'Semana del ' + plan.monday + '. ' + lines.join(', ') + '. ' + meals.replace(/\.$/, '') + '. ' + advice +
    (comment ? ' ' + comment : '')
}

export function syncedWeekAnswer(plan: Plan, diary: FoodDiary, minutes: number, synced: readonly WeeklyResult[], comment = '', brief = false) {
  return weekAnswer(plan, combinedWeek(plan, [], synced).summary, diaryLine(plan, diary), minutes, [], synced, comment, brief)
}
