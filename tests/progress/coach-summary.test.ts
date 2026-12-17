import { describe, expect, it } from 'vitest'
import { coachSummary } from '../../src/progress/coach-summary'
import type { JournalRecord } from '../../src/progress/journal'
import type { WeightUnit } from '../../src/progress/types'

const today = '2027-01-05'
const weight = (date: string, value: number, unit: WeightUnit = 'lb'): JournalRecord =>
  ({ date, weight: { value, unit }, adult: true })
const measure = (date: string, measures: JournalRecord['measures']): JournalRecord =>
  ({ date, measures, adult: true })

describe('Respuesta privada del coach sobre peso y medidas', () => {
  it('distingue un aumento semanal de un peso mensual estable sin inventar causas', () => {
    const records = Object.freeze([weight(today, 151), weight('2026-12-31', 151), weight('2027-01-03', 150)])
    const before = structuredClone(records)
    const text = coachSummary(records, 25, 'lb', today, 'weight')
    expect(text).toContain('151 lb el 5 de enero de 2027')
    expect(text).toMatch(/Subió 1 lb .*semana anterior.*3 de enero/)
    expect(text).toMatch(/Se mantuvo igual .*mes anterior.*31 de diciembre de 2026/)
    expect(text).not.toMatch(/últimos registros|porque|comida|dieta|meta|debes|proyección/i)
    expect(records).toEqual(before)
  })

  it('cuando coinciden ambas referencias dice la variación una sola vez', () => {
    const records = [weight('2026-12-31', 150), weight(today, 151)]
    const text = coachSummary(records, 25, 'kg', today, 'weight')
    expect(text).toContain('68.49 kg')
    expect(text).toContain('0.45 kg')
    expect(text).toContain('semana anterior y del mes anterior')
    expect(text.match(/Subió/g)).toHaveLength(1)
    expect(text).not.toMatch(/últimos registros|lb/)
  })

  it('normaliza unidades y conserva un cambio reciente distinto de las dos tendencias', () => {
    const text = coachSummary([
      weight('2026-12-31', 149), weight('2027-01-03', 150),
      weight('2027-01-04', 152), weight(today, 68.49244787, 'kg'),
    ], 23, 'lb', today, 'weight')
    expect(text).toMatch(/Subió 1 lb .*semana anterior/)
    expect(text).toMatch(/Subió 2 lb .*mes anterior/)
    expect(text).toMatch(/Bajó 1 lb .*dos últimos registros.*4 al 5 de enero de 2027/)
  })

  it('si falta la semana anterior no presenta los últimos datos como cambio semanal', () => {
    const text = coachSummary([weight('2027-01-04', 152), weight(today, 150)], 30, 'lb', today, 'weight')
    expect(text).toContain('Faltan datos para comparar con la semana anterior')
    expect(text).toMatch(/Bajó 2 lb .*dos últimos registros/)
    expect(text).not.toContain('mes anterior')
  })

  it('compara la zona solicitada usando sus propias fechas civiles y omite datos ajenos a esa medida', () => {
    const records = [
      measure('2024-02-29', { waist: 82, legs: 55 }), weight('2024-03-01', 150),
      measure('2024-03-03', { waist: 81.5 }), measure('2024-03-04', { arms: 31 }),
    ]
    const text = coachSummary(records, 18, 'lb', '2024-03-05', 'waist')
    expect(text).toContain('cintura')
    expect(text).toContain('81.5 cm el 3 de marzo de 2024')
    expect(text).toMatch(/Bajó 0.5 cm .*mes anterior.*29 de febrero/)
    expect(text).not.toMatch(/semana|piernas|peso|brazos|150|31|55/)
  })

  it('omite meses intermedios sin mediciones y conserva diferencias menores de una centésima', () => {
    const records = [measure('2024-02-29', { chest: 92.001 }), measure(today, { chest: 92 })]
    const text = coachSummary(records, 28, 'lb', today, 'chest')
    expect(text).toContain('Faltan datos para comparar con el mes anterior')
    expect(text).toMatch(/Bajó menos de 0.01 cm .*dos últimos registros.*29 de febrero de 2024/)
    expect(text).not.toContain('Se mantuvo')
  })

  it('con un solo dato válido indica su valor y fecha sin sugerir cambios', () => {
    const records = [
      weight(today, 160), weight('2027-01-06', 182), weight('2026-02-29', 177), weight('2027-01-01', NaN),
      measure('2026-12-25', { legs: -1, chest: Infinity }), measure('2027-01-03', { legs: 51 }),
    ]
    expect(coachSummary(records, 25, 'kg', today, 'weight'))
      .toBe('Tu único registro de peso es de 72.57 kg, del 5 de enero de 2027.')
    expect(coachSummary(records, 25, 'kg', today, 'legs'))
      .toBe('Tu único registro de piernas es de 51 cm, del 3 de enero de 2027.')
    expect(coachSummary(records, 25, 'lb', today, 'chest')).toBe('Aún no tengo registros de pecho.')
  })

  it('una corrección del mismo día sustituye la anterior sin generar una variación', () => {
    const text = coachSummary([weight(today, 151), weight(today, 152)], 25, 'lb', today, 'weight')
    expect(text).toContain('152 lb')
    expect(text).not.toMatch(/151|subió|bajó|últimos registros/i)
  })

  it('en el resumen general prioriza tres datos y completa los que falten con otras zonas', () => {
    const record = measure(today, { waist: 86, abdomen: 89, arms: 32, legs: 52, chest: 95 })
    const text = coachSummary([{ ...record, weight: { value: 150, unit: 'lb' } }], 24, 'lb', today, 'all')
    expect(text).toMatch(/peso.*150 lb.*cintura.*86 cm.*abdomen.*89 cm/)
    expect(text).not.toMatch(/brazos|piernas|pecho/)
    const others = coachSummary([measure(today, { chest: 95, arms: 32, legs: 52 })], 24, 'kg', today, 'all')
    expect(others).toMatch(/pecho.*95 cm.*brazos.*32 cm.*piernas.*52 cm/)
    expect(others).not.toMatch(/peso|cintura|abdomen/)
  })

  it('da una frase por dato en la respuesta general, con referencias semanales, mensuales y últimas', () => {
    const records = [
      { ...weight('2026-12-31', 151), measures: { waist: 81 } },
      weight('2027-01-03', 150), { ...weight('2027-01-04', 152), measures: { abdomen: 90 } },
      { ...weight(today, 151), measures: { waist: 80, abdomen: 90 } },
    ]
    const text = coachSummary(records, 26, 'lb', today, 'all')
    expect(text).toMatch(/peso al 5 de enero subió 1 lb .*semana anterior y se mantuvo en 151 lb .*mes anterior/)
    expect(text).toMatch(/cintura al 5 de enero bajó 1 cm .*mes anterior/)
    expect(text).toMatch(/abdomen se mantuvo en 90 cm .*dos últimos registros, del 4 al 5 de enero de 2027/)
    expect(text.split('. ')).toHaveLength(3)
  })

  it.each([15, 16, 17, NaN, 18.1, 111])('con edad %s no lee ni revela datos de la bitácora', age => {
    const records = [weight(today, 155), measure(today, { abdomen: 82 })]
    const text = coachSummary(records, age, 'lb', today, 'all')
    expect(text).toBe(coachSummary([], age, 'kg', today, 'abdomen'))
    expect(text).not.toMatch(/\d|peso|abdomen|lb|kg|cm|registro/)
  })

  it('cumplir la mayoría de edad no habilita valores ni comparaciones de la adolescencia', () => {
    const teen = { ...weight('2027-01-02', 155), measures: { waist: 81 }, adult: false }
    const now = weight(today, 160)
    expect(coachSummary([teen, now], 18, 'lb', today, 'all')).toEqual(coachSummary([now], 18, 'lb', today, 'all'))
    expect(coachSummary([teen], 18, 'lb', today, 'all')).toBe(coachSummary([], 18, 'lb', today, 'all'))
    expect(coachSummary([now], 18, 'lb', '2027-02-29', 'all')).not.toContain('160')
  })
})
