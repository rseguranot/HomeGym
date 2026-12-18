import { journalMetrics } from './local-intent'
import { coachSummary } from '../progress/coach-summary'
import type { Journal } from '../progress/journal'
import type { WeightUnit } from '../progress/types'

export const privateMeasurements = 'Puedes consultar tu actividad y tu constancia en Progreso. No comparo medidas en este perfil.'
export const discomfortReply = 'Detente si sientes dolor. Durante la rutina, usa «Tengo una molestia» para pausarla. Si te preocupa o persiste, consulta con un profesional de salud.'

export function projectionAnswer(age: number) {
  if (!Number.isInteger(age) || age < 18 || age > 110) return privateMeasurements
  return 'Todavía no hay una estimación de peso a tres o seis meses en HomeGym. Puedes revisar tus registros y su evolución en Progreso → Peso y medidas.'
}

/** El llamador verifica que la intención sea journal antes de acceder a la bitácora. */
export function journalAnswer(text: string, records: Journal['records'], age: number,
  unit: WeightUnit, today: string) {
  if (!Number.isInteger(age) || age < 18 || age > 110) return privateMeasurements
  const metrics = journalMetrics(text)
  return metrics.length
    ? metrics.map(metric => coachSummary(records, age, unit, today, metric)).join(' ')
    : coachSummary(records, age, unit, today, 'all')
}
