import { describe, expect, it } from 'vitest'
import type { Answers, Snapshot } from '../../src/contracts'
import type { AccountView } from '../../src/contracts/accounts'
import { transition } from '../../src/domain/actions'
import { generatePlan } from '../../src/domain/plan'
import { acceptedFoodAgenda, plannedDraft, profileMenu, shoppingList } from '../../src/food'
import { recipeGuide } from '../../src/food/recipes'
import { menuAnswer } from '../../src/coach/menu-answer'
import { buildFoodPlan } from '../../src/integration/food-plan'
import { first, other, second } from './fixtures'

const owner = { id: first.id, householdId: first.householdId }

function account() {
  const answers: Answers = {
    age: 25, gender: 'Femenino', goal: 'Ganar fuerza', level: 'Principiante', days: [0, 2, 4],
    time: '08:30', minutes: 20, location: 'Casa', equipment: ['Sin equipo'],
    limitations: ['Sin restricciones'], diet: 'Variada', allergies: ['Ninguna'], motivation: 'Dame ánimo',
  }
  const profile = { id: owner.id, name: 'Ana', email: 'ana@example.test' }
  const draft = generatePlan(profile.id, answers, 1, new Date(2026, 11, 31, 12))
  const state: Snapshot = { profile, answers, draft, revision: 1, step: 0 }
  const changed = transition(state, state.revision, {
    type: 'replace', mealId: draft.days[0].meals[0].id, title: 'Casabe con aguacate',
  })
  const snapshot = transition(changed, changed.revision, { type: 'accept' })
  const view: AccountView = {
    name: profile.name, email: profile.email, status: 'active', role: 'member', snapshot,
    family: {
      id: 'familia', name: 'Familia de prueba', households: [{ id: owner.householdId, name: 'Casa' }],
      members: [{ ...owner, name: profile.name, role: 'member' }],
    },
  }
  return { view, changed, plan: snapshot.active!, breakfast: draft.days[0].meals[0].id }
}

describe('Plan semanal aceptado de E1 en la cuenta de E2', () => {
  it('respeta los ingredientes de cada versión guardada de la chía con mango al explicar la receta', () => {
    const { view, plan, breakfast } = account()
    const [monday, ...rest] = plan.days
    const [firstMeal, ...laterMeals] = monday.meals
    const question = '¿Cómo preparo el desayuno del lunes?'

    for (const ingredients of [['chía', 'bebida de arroz', 'mango'], ['chía', 'mango']]) {
      const saved = { ...firstMeal, title: 'Chía con mango', ingredients }
      const current = {
        ...view, snapshot: { ...view.snapshot!, active: {
          ...plan, days: [{ ...monday, meals: [saved, ...laterMeals] }, ...rest],
        } },
      }
      const food = buildFoodPlan({ mode: 'account', view: current }, {
        changes: {}, portions: 1.5, period: { start: monday.date, days: 7 },
      }, [])
      if (food.status !== 'ready') throw new Error('Se esperaba un menú completo.')
      const draft = plannedDraft(food.menu, first.id, breakfast)
      const actual = draft.ingredients.map(item => item.ingredient)
      expect(actual).toEqual(ingredients)
      const steps = recipeGuide(draft.title, draft.portions, actual)!.steps
      const answer = menuAnswer(question, monday.date, food)
      for (const step of steps) expect(answer).toContain(step)
      if (ingredients.includes('bebida de arroz')) {
        expect(steps[0]).toContain('con la bebida de arroz')
        expect(answer).toContain('bebida de arroz · 225 ml')
      } else {
        expect(steps[0]).toBe('Remueve la chía ya hidratada.')
        expect(answer).not.toContain('bebida de arroz')
      }
    }
  })

  it('mantiene las 35 comidas, el desayuno corregido y los días de descanso sin modificar E1', () => {
    const { view, plan, breakfast } = account()
    const original = structuredClone(view)
    const profile = { ...first, portionsByMeal: { [breakfast]: 0.75 } }
    const agenda = acceptedFoodAgenda(view, profile)
    expect(agenda).toMatchObject({ status: 'ready', revision: plan.revision, monday: '2026-12-28' })
    if (agenda.status !== 'ready') throw new Error('Se esperaba un menú completo.')
    expect(agenda.days).toHaveLength(7)
    expect(agenda.days[6].date).toBe('2027-01-03')
    const personal = profileMenu(agenda.menu, first.id)
    expect(personal.flatMap(day => day.meals)).toHaveLength(35)
    expect(personal).toMatchObject(plan.days.map(({ date, meals }) => ({ date, meals })))
    expect(personal[0].meals[0]).toMatchObject({ id: breakfast, title: 'Casabe con aguacate', portions: 0.75 })
    expect(plannedDraft(agenda.menu, first.id, breakfast).title).toBe('Casabe con aguacate')
    expect(shoppingList(agenda.menu, owner).general.some(item => item.ingredient === 'cebollín')).toBe(false)
    expect(agenda.days[0].meals[0].ingredients).not.toBe(plan.days[0].meals[0].ingredients)
    expect(agenda.menu.days[0].dishes[0].ingredients).not.toBe(plan.days[0].meals[0].ingredients)
    expect(JSON.stringify(agenda)).not.toMatch(/email|workout|allergies|@example|reason/)
    expect(acceptedFoodAgenda(view, profile)).toEqual(agenda)
    expect(view).toEqual(original)
  })

  it('sin porciones conserva la agenda y señala todas las pendientes, sin habilitar compras', () => {
    const { view, breakfast } = account()
    const agenda = acceptedFoodAgenda(view)
    expect(agenda.status).toBe('review')
    expect(agenda.menu).toBeUndefined()
    const meals = agenda.days.flatMap(day => day.meals)
    expect(meals).toHaveLength(35)
    expect(meals.every(item => item.portions === undefined && item.issues.includes('missing-portions'))).toBe(true)
    expect(meals[0]).toMatchObject({ id: breakfast, title: 'Casabe con aguacate' })
    const partial = acceptedFoodAgenda(view, { ...owner, portionsByMeal: { [breakfast]: 0.5 } })
    expect(partial.days[0].meals[0]).toMatchObject({ portions: 0.5, issues: [] })
    expect(partial.days[0].meals[1].issues).toEqual(['missing-portions'])
  })

  it.each([0, -1, Infinity, NaN])('una porción explícita inválida %s requiere revisión', portions => {
    const { view, breakfast } = account()
    const agenda = acceptedFoodAgenda(view, { ...first, portionsByMeal: { [breakfast]: portions } })
    expect(agenda.menu).toBeUndefined()
    expect(agenda.days[0].meals[0].issues).toEqual(['invalid-portions'])
  })

  it.each([
    { title: 'Casabe parecido' }, { ingredients: [] }, { ingredients: ['casabe', 'aguacate'] },
    { ingredients: ['casabe', 'aguacate', 'tomate', 'huevo'] },
  ])('no supone equivalencias si cambia la receta %j', changes => {
    const { view, plan } = account()
    Object.assign(plan.days[0].meals[0], changes)
    const agenda = acceptedFoodAgenda(view, first)
    expect(agenda.menu).toBeUndefined()
    expect(agenda.days[0].meals[0]).toMatchObject({ ...changes, issues: ['unmatched-recipe'], portions: 1 })
  })

  it('aplica tanto las restricciones de E1 como las vigentes, sin reemplazar una comida en silencio', () => {
    const { view } = account()
    const days = view.snapshot!.active!.days
    Object.assign(days[1].meals[0], { title: 'Pan con nueces', ingredients: ['pan de trigo', 'nueces', 'guineo maduro'] })
    Object.assign(days[2].meals[0], { title: 'Avena con leche', ingredients: ['avena', 'leche', 'canela'] })
    view.snapshot!.answers.allergies = ['Nueces']
    const agenda = acceptedFoodAgenda(view, {
      ...first, diet: 'Vegetariana', intolerances: ['leche'], professionalAvoid: ['yautía'],
      exclusions: [{ kind: 'dish', name: 'Casabe con aguacate', duration: 'week', from: '2026-12-30' }],
    })
    expect(agenda.status).toBe('review')
    expect(agenda.days[0].meals[0].issues).toEqual([])
    expect(agenda.days[3].meals[0]).toMatchObject({ title: 'Casabe con aguacate', issues: ['restricted'] })
    for (const ingredient of ['nueces', 'pollo', 'leche', 'yautía']) {
      const found = agenda.days.flatMap(day => day.meals).find(meal => meal.ingredients.includes(ingredient))
      expect(found?.issues).toEqual(['restricted'])
    }
  })

  it('rechaza borradores, membresías inactivas, perfiles ajenos y datos de un hogar anterior', () => {
    const { view, changed, plan } = account()
    expect(() => acceptedFoodAgenda({ ...view, snapshot: changed })).toThrow(/aceptar/)
    expect(() => acceptedFoodAgenda({ ...view, status: 'inactive' })).toThrow(/activa/)
    expect(() => acceptedFoodAgenda(view, second)).toThrow(/perfil/)
    expect(() => acceptedFoodAgenda(view, { ...owner, householdId: other.householdId })).toThrow(/hogar/)
    plan.profileId = second.id
    expect(() => acceptedFoodAgenda(view)).toThrow(/perfil/)
    plan.profileId = first.id
    view.family!.members = []
    expect(() => acceptedFoodAgenda(view)).toThrow(/hogar/)
  })

  it('rechaza restricciones ausentes, semanas incompletas, fechas incorrectas y duplicados', () => {
    const { view, plan } = account()
    const saved = view.snapshot!.answers.diet
    delete view.snapshot!.answers.diet
    expect(() => acceptedFoodAgenda(view)).toThrow(/dieta/)
    view.snapshot!.answers.diet = saved
    const last = plan.days.pop()!
    expect(() => acceptedFoodAgenda(view)).toThrow(/Semana/)
    plan.days.push(last)
    last.date = plan.monday
    expect(() => acceptedFoodAgenda(view)).toThrow(/Día/)
    last.date = '2027-01-03'
    last.meals[1].id = last.meals[0].id
    expect(() => acceptedFoodAgenda(view)).toThrow(/comida/)
  })
})
