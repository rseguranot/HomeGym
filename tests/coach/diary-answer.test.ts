import { expect, it } from 'vitest'
import { diaryAnswer } from '../../src/coach/diary-answer'
import { slots } from '../../src/food/catalog'
import type { ConfirmedMeal } from '../../src/food/diary'

function meal(date: string, slot: number, title: string): ConfirmedMeal {
  return { id: title, profileId: 'ana', date, title, slot: slots[slot], estimatedKcal: 70,
    source: 'menu', ingredients: [], ingredientsVerified: true, portions: 2 }
}
const today = '2027-01-04'
const entries = [
  meal(today, 3, 'Piña'), meal(today, 1, 'Mandarina'), meal('2027-01-03', 4, 'Yuca'),
  meal('2026-12-31', 2, 'Moro'), meal('2027-01-05', 0, 'Avena'),
]
const ask = (question: string, age = 30, profileId = 'ana') =>
  diaryAnswer(question, { entries, profileId: 'ana', revision: 3 }, profileId, age, today)

it('separa fechas civiles y turnos en el cambio de semana y año', () => {
  expect(ask('¿Qué cené ayer?')).toContain('Yuca')
  expect(ask('¿Qué comí anoche?')).toContain('Yuca')
  expect(ask('¿Qué comí anteayer?')).toContain('Sin comidas confirmadas')
  expect(ask('¿Qué desayuné ayer?')).toContain('Sin comidas confirmadas')
  expect(ask('¿Qué comí la semana pasada?')).toMatch(/Moro.*Yuca/)
  expect(ask('¿Qué registré esta semana?')).not.toMatch(/Yuca|Moro|Avena/)
  expect(ask('¿Qué comí el lunes?')).toMatch(/Mandarina.*Piña/)
  expect(ask('¿Qué registré de merienda de la mañana?')).not.toContain('Piña')
  expect(ask('¿Qué registré de merienda de la tarde?')).not.toContain('Mandarina')
  expect(ask('¿Qué comí el lunes y miércoles?')).toContain('Indica')
})

it('distingue merendé y he cenado aunque haya otros turnos', () => {
  const diary = { entries: [...entries, meal(today, 4, 'Mangú')], profileId: 'ana', revision: 4 }
  const dinner = diaryAnswer('¿Qué he cenado hoy?', diary, 'ana', 31, today)
  expect(dinner).toContain('Mangú')
  expect(dinner).not.toMatch(/Mandarina|Piña/)
  const snacks = diaryAnswer('¿Qué merendé hoy?', diary, 'ana', 31, today)
  expect(snacks).toMatch(/Mandarina.*Piña/)
  expect(snacks).not.toContain('Mangú')
})

it('solo suma los totales confirmados si el adulto los solicita', () => {
  expect(ask('¿Cuántas calorías registré hoy?')).toContain('140 kcal')
  expect(ask('¿Cuántas comidas confirmé hoy?')).toContain('2 comidas confirmadas')
  expect(ask('¿Qué comí hoy?')).not.toContain('kcal')
  expect(ask('¿Cuántas calorías registré hoy?', 16)).not.toContain('kcal')
  expect(ask('¿Qué comí hoy?', 25, 'juan')).not.toContain('Piña')
})
