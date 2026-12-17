import { describe, expect, it } from 'vitest'
import type { Snapshot } from '../../src/contracts'
import { transition } from '../../src/domain/actions'
import { demoFoodAgenda, demoHouseholdId } from '../../src/food/snapshot'
import { example } from '../domain/example'

function demoWeek(id = 'ana') {
  const initial: Snapshot = {
    profile: { id, name: 'Demo', email: `${id}@example.test` },
    answers: {}, revision: 0, step: 0,
  }
  const draft = transition(initial, 0, { type: 'generate', answers: example }, new Date(2026, 11, 31, 12))
  const mealId = draft.draft!.days[0].meals[0].id
  const edited = transition(draft, draft.revision, { type: 'replace', mealId, title: 'Casabe con aguacate' })
  const snapshot = transition(edited, edited.revision, { type: 'accept' })
  return { snapshot, edited, mealId, profile: { id, householdId: demoHouseholdId(id) } }
}

describe('Agenda de la semana activa de la demo', () => {
  it('conserva las 35 comidas y el desayuno corregido sin mutar la semana ni inventar porciones', () => {
    const { snapshot, mealId } = demoWeek()
    const before = structuredClone(snapshot)
    const agenda = demoFoodAgenda(snapshot)
    expect(agenda).toMatchObject({
      profileId: 'ana', householdId: 'demo:ana', monday: '2026-12-28',
      revision: snapshot.active!.revision, status: 'review',
    })
    expect(agenda.days).toMatchObject(snapshot.active!.days.map(({ date, meals }) => ({ date, meals })))
    const meals = agenda.days.flatMap(day => day.meals)
    expect(meals).toHaveLength(35)
    expect(meals[0]).toMatchObject({ id: mealId, title: 'Casabe con aguacate' })
    expect(meals.every(meal => meal.portions === undefined && meal.issues.includes('missing-portions'))).toBe(true)
    expect(agenda.menu).toBeUndefined()
    expect(demoFoodAgenda(structuredClone(snapshot))).toEqual(agenda)
    expect(snapshot).toEqual(before)
  })

  it('exige porciones explícitas para toda la semana y respeta la cantidad particular del desayuno', () => {
    const { snapshot, profile, mealId } = demoWeek()
    const portionsByMeal = { [mealId]: 0.75 }
    const partial = demoFoodAgenda(snapshot, { ...profile, portionsByMeal })
    expect(partial.days[0].meals[0].issues).toEqual([])
    expect(partial.status).toBe('review')
    expect(partial.menu).toBeUndefined()
    const complete = demoFoodAgenda(snapshot, { ...profile, portions: 1, portionsByMeal })
    expect(complete.status).toBe('ready')
    expect(complete.menu?.days[0].dishes[0]).toMatchObject({
      title: 'Casabe con aguacate', servings: [{ profileId: profile.id, mealId, portions: 0.75 }],
    })
  })

  it('rechaza el borrador y los cruces de plan, perfil y hogar', () => {
    const { snapshot, edited, profile } = demoWeek()
    const other = demoWeek('juan')
    expect(profile.householdId).not.toBe(other.profile.householdId)
    expect(() => demoHouseholdId('  ')).toThrow(/perfil/)
    expect(() => demoFoodAgenda(edited)).toThrow(/aceptar/)
    expect(() => demoFoodAgenda({ ...snapshot, active: other.snapshot.active })).toThrow(/perfil/)
    expect(() => demoFoodAgenda(snapshot, { ...profile, id: other.profile.id })).toThrow(/perfil/)
    expect(() => demoFoodAgenda(snapshot, { ...profile, householdId: other.profile.householdId })).toThrow(/hogar/)
  })

  it.each([
    { diet: 'Vegetariana', allergies: ['Ninguna'] },
    { diet: 'Variada', allergies: ['Nueces'] },
  ])('combina dieta y alergias de la semana y del perfil sin sustituir platos, con %j en E1', answers => {
    const { snapshot, profile } = demoWeek()
    Object.assign(snapshot.active!.days[1].meals[0], {
      title: 'Pan con nueces', ingredients: ['pan de trigo', 'nueces', 'guineo maduro'],
    })
    const current = answers.diet === 'Vegetariana'
      ? { diet: 'Variada', allergies: ['Nueces'] }
      : { diet: 'Vegetariana', allergies: ['Ninguna'] }
    const agenda = demoFoodAgenda({ ...snapshot, answers }, { ...profile, ...current, portions: 1 })
    expect(agenda.status).toBe('review')
    expect(agenda.menu).toBeUndefined()
    const meals = agenda.days[0].meals
    expect(meals[0]).toMatchObject({ title: 'Casabe con aguacate', issues: [] })
    expect(meals[1]).toMatchObject({ title: 'Manzana', issues: [] })
    expect(agenda.days[1].meals[0]).toMatchObject({ title: 'Pan con nueces', issues: ['restricted'] })
    expect(meals[2]).toMatchObject({ title: 'Pollo con arroz', issues: ['restricted'] })
  })

  it('impide importar sin dieta o alergias del cuestionario', () => {
    const { snapshot } = demoWeek()
    expect(() => demoFoodAgenda({ ...snapshot, answers: { diet: 'Variada' } })).toThrow(/alergias/)
    expect(() => demoFoodAgenda({ ...snapshot, answers: { allergies: ['Ninguna'] } })).toThrow(/dieta/)
  })
})
