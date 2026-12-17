import { describe, expect, it } from 'vitest'
import { choices, type Answers } from '../../src/contracts'
import { mealAlternatives } from '../../src/domain/menu'
import { generatePlan } from '../../src/domain/plan'
import { PlannerError, saveAnswers } from '../../src/domain/questionnaire'
import { example } from './example'

function plan(overrides: Partial<Answers> = {}) {
  return generatePlan('ana', { ...example, ...overrides }, 1)
}

describe('Cuestionario de la demostración', () => {
  it.each([14, 15.5, 111, NaN])('impide guardar o generar con edad %s', age => {
    expect(() => saveAnswers({}, { age }, 1)).toThrow(/15 y 110/)
    expect(() => plan({ age })).toThrow(/15 y 110/)
  })

  it.each([15, 16, 17])('prioriza la constancia a los %i años', age => {
    expect(plan({ age }).reason).toContain('constancia')
    expect(() => plan({ age, goal: 'Bajar de peso' })).toThrow(/18 años/)
    expect(() => saveAnswers({ age }, { goal: 'Bajar de peso' }, 3)).toThrow(/18 años/)
  })

  it.each([18, 110])('admite la meta adulta a los %i años', age => {
    expect(plan({ age, goal: 'Bajar de peso' }).reason).toContain('bajar de peso')
  })

  it('al corregir edad o lugar descarta solo lo que se volvió incompatible', () => {
    const current = { age: 18, goal: 'Bajar de peso', location: 'Gimnasio', equipment: ['Máquinas', 'Bandas'] }
    expect(saveAnswers(current, { age: 17, location: 'Casa' }, 1)).toEqual({
      age: 17, location: 'Casa', equipment: ['Bandas'],
    })
    expect(saveAnswers({ ...current, equipment: ['Máquinas'] }, { location: 'Casa' }, 8).equipment).toBeUndefined()
  })

  it.each([
    { days: [] }, { days: [0, 0] }, { days: [1.5] }, { days: [-1] }, { days: [7] },
    { minutes: 25 }, { time: '00:60' }, { time: '9:00' }, { time: '12:30:20' },
    { equipment: ['Sin equipo', 'Bandas'] }, { equipment: ['Máquinas'] },
    { limitations: ['Sin restricciones', 'Sin saltos'] },
    { allergies: ['Ninguna', 'Gluten'] }, { allergies: ['Leche', 'Leche'] },
    { allergies: [] }, { allergies: ['Desconocida'] }, { diet: '' }, { goal: 'Otra meta' },
  ])('rechaza respuestas inválidas %j', overrides => {
    expect(() => plan(overrides)).toThrow(PlannerError)
  })

  it('rechaza respuestas incompletas y pasos negativos', () => {
    expect(() => generatePlan('ana', { age: 18 } as Answers, 1)).toThrow(/género/)
    expect(() => saveAnswers({}, {}, -1)).toThrow(/paso/)
  })
})

describe('Semana de lunes a domingo', () => {
  it('usa la fecha local en domingo al cruzar de año y cambia de semana a medianoche', () => {
    const sunday = generatePlan('ana', example, 6, new Date(2027, 0, 3, 23, 59))
    expect(sunday.monday).toBe('2026-12-28')
    expect(sunday.days.map(day => day.date)).toEqual([
      '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
    ])
    const monday = generatePlan('ana', example, 7, new Date(2027, 0, 4, 0, 0))
    expect(monday.monday).toBe('2027-01-04')
  })

  it('incluye el 29 de febrero en año bisiesto', () => {
    const leap = generatePlan('ana', example, 1, new Date(2028, 1, 29))
    expect(leap.days[1]?.date).toBe('2028-02-29')
  })

  it('organiza tres días en casa sin equipo con cuatro descansos y cinco comidas diarias', () => {
    const week = plan()
    expect(week.days.map(day => Boolean(day.workout))).toEqual([true, false, true, false, true, false, false])
    expect(week.days.flatMap(day => day.workout?.exercises ?? []).join(' ')).not.toMatch(/máquina|banda|mancuerna/i)
    for (const day of week.days) {
      expect(day.meals.map(meal => meal.slot)).toEqual([
        'Desayuno', 'Merienda de la mañana', 'Almuerzo', 'Merienda de la tarde', 'Cena',
      ])
    }
    expect(new Set(week.days.flatMap(day => day.meals.map(meal => meal.id))).size).toBe(35)
    expect(week.reason).toContain('3 sesiones de 20 minutos en casa sin equipo')
  })

  it.each([10, 15, 20, 30, 45, 60])('admite entre uno y siete días de %i minutos', minutes => {
    for (let count = 1; count <= 7; count++) {
      const days = Array.from({ length: count }, (_, i) => 6 - i)
      const sessions = plan({ minutes, days, time: '23:59' }).days.flatMap(day => day.workout ?? [])
      expect(sessions).toHaveLength(count)
      expect(sessions.every(session => session.time === '23:59' && session.minutes === minutes)).toBe(true)
      expect(new Set(sessions.map(session => session.id)).size).toBe(count)
    }
  })

  it.each([['Mancuernas', 'mancuerna'], ['Bandas', 'banda'], ['Máquinas', 'máquina']])(
    'adapta las sesiones al equipo %s y respeta ambas restricciones', (item, keyword) => {
      const week = plan({
        location: 'Gimnasio', equipment: [item], minutes: 60, level: 'Avanzado',
        goal: 'Mejorar resistencia', limitations: ['Sin saltos', 'Sin ejercicios de piso'],
        days: [0, 1, 2, 3, 4, 5, 6],
      })
      for (const day of week.days) {
        const exercises = day.workout!.exercises.join(' ').toLowerCase()
        expect(exercises).toContain(keyword)
        expect(exercises).not.toMatch(/salto|piso/)
        for (const term of ['máquina', 'mancuerna', 'banda']) {
          if (term !== keyword) expect(exercises).not.toContain(term)
        }
      }
    },
  )
})

describe('Menú y sustituciones', () => {
  const forbidden = [
    ['Huevo', /huevo/i],
    ['Leche', /leche|yogur|queso/i],
    ['Nueces', /nueces|nuez/i],
    ['Gluten', /gluten|trigo|pan |tostada|pasta|avena/i],
  ] as const

  it.each(choices.diet)('ofrece variedad con dieta %s y las 16 combinaciones de exclusiones', diet => {
    for (let mask = 0; mask < 16; mask++) {
      const excluded = forbidden.filter((_, i) => mask & (1 << i))
      const allergies = mask ? excluded.map(([name]) => name) : ['Ninguna']
      const { days } = plan({ diet, allergies })
      for (let i = 0; i < 5; i++) {
        expect(new Set(days.map(day => day.meals[i]!.title)).size).toBe(7)
      }
      const titles = new Set<string>()
      for (const day of days) {
        expect(new Set(day.meals.map(meal => meal.title)).size).toBe(5)
        for (const meal of day.meals) {
          const alternatives = mealAlternatives({ diet, allergies }, meal)
          expect(alternatives.length).toBeGreaterThanOrEqual(2)
          expect(alternatives.every(option => option.title !== meal.title &&
            option.id === meal.id && option.slot === meal.slot)).toBe(true)
          for (const item of [meal, ...alternatives]) titles.add([item.title, ...item.ingredients].join(' '))
        }
      }
      const text = [...titles].join('\n')
      if (diet !== 'Variada') expect(text).not.toMatch(/pollo|pescado|trucha/i)
      if (diet === 'Vegana') expect(text).not.toMatch(/huevo|leche|yogur|queso/i)
      for (const [, pattern] of excluded) expect(text).not.toMatch(pattern)
    }
  })
})
