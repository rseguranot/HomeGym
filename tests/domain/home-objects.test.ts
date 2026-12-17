import { describe, expect, it } from 'vitest'
import { choices } from '../../src/contracts'
import { generatePlan } from '../../src/domain/plan'
import { PlannerError, saveAnswers, validateAnswers } from '../../src/domain/questionnaire'
import { example } from './example'

const rope = 'Cuerda para saltar'
const monday = new Date(2026, 11, 14, 12)

describe('Objetos disponibles en casa', () => {
  it('ofrece la cuerda una vez y mantiene las mancuernas exclusivamente en equipo', () => {
    expect(choices.homeObjects.filter(item => item === rope)).toHaveLength(1)
    expect(choices.equipment).not.toContain(rope)
    expect(choices.equipment.filter(item => item === 'Mancuernas')).toHaveLength(1)
    expect(choices.homeObjects).not.toContain('Mancuernas')
    const answers = { ...example, equipment: ['Mancuernas'], homeObjects: [...choices.homeObjects] }
    expect(() => validateAnswers(answers)).not.toThrow()
    expect(generatePlan('ana', answers, 1, monday).days[0].workout?.exercises).toContain('Remo con mancuernas')
  })

  it('permite agregar y quitar la cuerda en perfiles anteriores sin alterar otras respuestas', () => {
    const original = { ...example, limitations: ['Sin saltos'] }
    const saved = saveAnswers(original, { homeObjects: [rope] }, 5)
    expect(saved).toEqual({ ...original, homeObjects: [rope] })
    expect(original).not.toHaveProperty('homeObjects')
    expect(saveAnswers(saved, { homeObjects: [] }, 5)).toEqual({ ...original, homeObjects: [] })
  })

  it.each([
    { homeObjects: [rope, rope] },
    { homeObjects: ['Cuerda'] },
    { homeObjects: ['Mancuernas'] },
    { equipment: [rope] },
  ])('rechaza duplicados y opciones fuera de su categoría %j', changes => {
    expect(() => saveAnswers({}, changes, 5)).toThrow(PlannerError)
    expect(() => validateAnswers({ ...example, ...changes })).toThrow(PlannerError)
  })

  it('registrar la cuerda no añade ejercicios ni cambia las comidas', () => {
    const without = generatePlan('ana', example, 1, monday)
    const withRope = generatePlan('ana', { ...example, homeObjects: [rope] }, 1, monday)
    expect(withRope.days).toEqual(without.days)
    expect(withRope.days.flatMap(day => day.workout?.exercises ?? []).join(' ')).not.toMatch(/cuerda|salto/i)
  })

  it('respeta «Sin saltos» también en un plan avanzado de resistencia', () => {
    const answers = {
      ...example, level: 'Avanzado', goal: 'Mejorar resistencia', days: [0, 1, 2, 3, 4, 5, 6],
      minutes: 45, limitations: ['Sin saltos'], focusAreas: ['Abdomen'],
    }
    const plan = generatePlan('ana', { ...answers, homeObjects: [rope] }, 1, monday)
    expect(plan.days).toEqual(generatePlan('ana', answers, 1, monday).days)
    for (const day of plan.days) {
      expect(day.workout!.exercises.join(' ')).not.toMatch(/salto|cuerda|escalador de montaña/i)
    }
  })
})
