import { describe, expect, it } from 'vitest'
import { projectHouseholdFood, type HouseholdFoodRequest } from '../../server/accounts/household-food'
import { Denied } from '../../server/port'
import type { AccountView } from '../../src/contracts/accounts'
import { generatePlan } from '../../src/domain/plan'
import {
  changePortions, planMenu, profileMenu, replaceDish, type FoodProfile, type Menu, type MenuPeriod,
} from '../../src/food'
import { buildFoodPlan } from '../../src/integration/food-plan'
import { example } from '../domain/example'

const start = '2028-02-28'
const second = '2028-03-06'
const fortnight = { start, days: 14 } as const
const february = { month: '2028-02' } as const
const householdId = 'casa'
const members = ['ana', 'bea'].map(id => ({ id, name: id, householdId, role: 'member' as const }))
const dinner = (date: string) => ({ date, slot: 'Cena' })

function person(id: string, period: MenuPeriod, portions: number, today: Date) {
  const profile: FoodProfile = { id, householdId, portions, diet: example.diet, allergies: example.allergies }
  const email = id + '@example.test'
  const active = generatePlan(id, example, 1, today)
  const view: AccountView = {
    status: 'active', role: 'member', email, name: id,
    family: { id: 'familia', name: 'Grupo', households: [{ id: householdId, name: 'Casa' }], members },
    snapshot: { profile: { id, name: id, email }, answers: example, active, step: 0, revision: 2 },
  }
  const result = buildFoodPlan({ mode: 'account', view }, { period, portions, changes: {} }, [])
  if (result.status !== 'ready') throw new Error('Falta el menú individual.')
  return { profile, view, menu: result.menu, authorized: true as const }
}

function setup(period: MenuPeriod, today = new Date(2028, 1, 29, 12)) {
  const a = person('ana', period, 1, today)
  const b = person('bea', period, 1.5, today)
  const request: HouseholdFoodRequest = {
    holder: a, participants: [b], stableOrder: true, period, shared: [], stock: { householdId },
  }
  return { request, a, b }
}

function select(cook: ReturnType<typeof person>, date: string, slot: string, title: string, portions: number) {
  const { profile, menu } = cook
  const day = profileMenu(menu, profile.id).find(item => item.date === date)!
  const meal = day.meals.find(item => item.slot === slot)!
  const chosen = meal.title === title ? menu : replaceDish(menu, [profile], meal.id, title)
  return { ...cook, menu: changePortions(chosen, meal.id, portions) }
}

describe('Compra conjunta del período exacto', () => {
  it('comparte solo el segundo lunes y conserva los IDs, las porciones y las elecciones de cada perfil', () => {
    const { request, a, b } = setup(fortnight)
    const holder = select(a, second, 'Cena', 'Pasta con tomate', 0.75)
    const other = select(b, second, 'Cena', 'Guiso de lentejas', 1.25)
    const shared = [dinner(second)]
    const input = { ...request, holder, participants: [other], shared }
    const original = structuredClone(input)
    const own = projectHouseholdFood(input)
    const inverse = projectHouseholdFood({ ...input, holder: other, participants: [holder] })
    expect(own.period).toEqual(fortnight)
    expect(own.monday).toBe(start)
    expect(own.personal.flatMap(day => day.meals)).toHaveLength(70)
    expect(own.personal[0].meals[4].cooking).toBe('individual')
    expect(own.personal[7].meals[4]).toMatchObject({
      id: 'ana-2028-03-06-m4', title: 'Pasta con tomate', portions: 0.75, cooking: 'shared',
    })
    expect(inverse.personal[7].meals[4]).toMatchObject({ id: 'bea-2028-03-06-m4', portions: 1.25 })
    expect(own.cooking).toMatchObject([{ ...dinner(second), title: 'Pasta con tomate', portions: 2 }])
    expect(own.cooking[0].ingredients).toContainEqual({ ingredient: 'albahaca', unit: 'g', quantity: 10 })
    expect(inverse.cooking).toEqual(own.cooking)
    expect(inverse.shopping).toEqual(own.shopping)
    expect(own.shopping.freshWeeks.map(week => week.monday)).toEqual([start, second])
    expect(JSON.stringify(own)).not.toMatch(/bea|@|allergies|profileIds/)
    expect(JSON.stringify(inverse)).not.toContain('ana-2028')
    expect(input).toEqual(original)
  })

  it('mantiene privadas las preparaciones separadas de la segunda semana y suma ambas a la compra', () => {
    const { request, a, b } = setup(fortnight)
    function restricted(cook: typeof a, professionalAvoid: string[]) {
      const profile = { ...cook.profile, professionalAvoid }
      return { ...cook, profile, menu: planMenu({ period: fortnight, profiles: [profile] }) }
    }
    const holder = restricted(a, [
      'pollo', 'lentejas', 'pasta de trigo', 'guandules', 'pescado', 'habichuelas', 'berenjena', 'auyama',
    ])
    const guest = select(restricted(b, ['huevo']), second, 'Cena', 'Guiso de lentejas', 1.25)
    const shared = [dinner(second)]
    const own = projectHouseholdFood({ ...request, shared, holder, participants: [guest] })
    const inverse = projectHouseholdFood({ ...request, shared, holder: guest, participants: [holder] })
    expect(own.cooking).toMatchObject([
      { ...dinner(second), cooking: 'separate', title: 'Tortilla de espinaca', portions: 1 },
    ])
    expect(inverse.cooking).toMatchObject([
      { ...dinner(second), cooking: 'separate', title: 'Guiso de lentejas', portions: 1.25 },
    ])
    expect(JSON.stringify(own)).not.toContain('Guiso de lentejas')
    expect(JSON.stringify(inverse)).not.toContain('Tortilla de espinaca')
    expect(inverse.shopping).toEqual(own.shopping)
    expect(own.shopping.general.map(item => item.ingredient)).toEqual(expect.arrayContaining(['huevo', 'lentejas']))
  })

  it('una ausencia el primer lunes no anula el siguiente ni descuenta dos veces la compra marcada', () => {
    const { request, a, b } = setup(fortnight)
    const shared = [dinner(start), dinner(second)]
    const full = projectHouseholdFood({ ...request, shared })
    const total = full.shopping.general.find(item => item.ingredient === 'huevo')!.quantity
    const purchased = [{ ingredient: 'huevo', unit: 'unidad' as const, quantity: total }]
    const result = projectHouseholdFood({
      ...request, holder: b, participants: [a], shared,
      absences: [{ ...dinner(start), profileId: 'bea' }], stock: { householdId, purchased },
    })
    expect(result.personal[0].meals.map(item => item.slot)).not.toContain('Cena')
    expect(result.personal[7].meals[4].cooking).toBe('shared')
    expect(result.cooking).toMatchObject([{ ...dinner(second), portions: 2.5 }])
    expect(result.shopping.leftovers).toContainEqual({ ...purchased[0], quantity: 3 })
    expect(result.shopping.general.find(item => item.ingredient === 'huevo')).toMatchObject({
      quantity: total - 3, covered: total - 3, toBuy: 0,
    })
  })

  it('cubre febrero bisiesto desde el martes, con varias cenas de lunes y una sola despensa', () => {
    const { request, a, b } = setup(february)
    function breakfasts(person: typeof a) {
      return person.menu.days.reduce((current, day) =>
        select(current, day.date, 'Desayuno', 'Huevos con tomate', person.profile.portions), person)
    }
    const chives = { ingredient: 'cebollín', unit: 'g' as const, quantity: 80 }
    const shared = [dinner('2028-02-07'), dinner('2028-02-21'), dinner('2028-02-29')]
    const result = projectHouseholdFood({
      ...request, holder: breakfasts(a), participants: [breakfasts(b)], shared,
      absences: [{ ...dinner('2028-02-14'), profileId: 'ana' }],
      stock: { householdId, pantry: [chives], purchased: [{ ...chives, quantity: 20 }] },
    })
    expect(result.period).toEqual(february)
    expect(result.personal).toHaveLength(29)
    expect(result.personal[0].date).toBe('2028-02-01')
    expect(result.personal[28].date).toBe('2028-02-29')
    expect(result.personal.flatMap(day => day.meals)).toHaveLength(144)
    expect(result.cooking.map(({ date, slot }) => ({ date, slot }))).toEqual(shared)
    expect(result.personal[27].meals[4].cooking).toBe('individual')
    const { general, freshWeeks } = result.shopping
    expect(freshWeeks.map(week => week.monday)).toEqual([
      '2028-01-31', '2028-02-07', '2028-02-14', '2028-02-21', '2028-02-28',
    ])
    const weeks = freshWeeks.map(week => week.items.find(item => item.ingredient === 'cebollín')!)
    expect(weeks.map(item => item.covered)).toEqual([75, 25, 0, 0, 0])
    expect(weeks.reduce((sum, item) => sum + item.toBuy, 0)).toBe(262.5)
    expect(general.find(item => item.ingredient === 'cebollín')).toMatchObject({
      quantity: 362.5, covered: 100, toBuy: 262.5,
    })
  })

  it.each([
    ['2027-02', 28], ['2028-04', 30], ['2028-03', 31],
  ] as const)('cubre exactamente el mes %s sin agregar días de entrenamiento', (month, count) => {
    const { request } = setup({ month }, new Date(month + '-15T12:00:00'))
    const result = projectHouseholdFood(request)
    expect(result.personal).toHaveLength(count)
    expect(result.personal.at(-1)?.date).toBe(month + '-' + count)
    expect(new Set(result.personal.flatMap(day => day.meals.map(meal => meal.id))).size).toBe(count * 5)
  })

  it('acepta la semana explícita y conserva la forma anterior sin período ni menús', () => {
    const period = { start, days: 7 } as const
    const { request, a, b } = setup(period)
    const updated = select(a, start, 'Cena', 'Pasta con tomate', 1.75)
    const weekly = projectHouseholdFood({ ...request, holder: updated })
    expect(weekly.period).toEqual(period)
    expect(weekly.personal[0].meals[4]).toMatchObject({ title: 'Pasta con tomate', portions: 1.75 })
    const legacy = projectHouseholdFood({
      ...request, period: undefined, holder: { ...a, menu: undefined }, participants: [{ ...b, menu: undefined }],
    })
    expect(legacy).not.toHaveProperty('period')
    expect(legacy.personal.flatMap(day => day.meals)).toHaveLength(35)
  })

  it('rechaza períodos incompletos y cruces de perfil, hogar, servicio o fecha', () => {
    const { request, a, b } = setup(fortnight)
    const bad = (menu?: Menu) =>
      expect(() => projectHouseholdFood({ ...request, participants: [{ ...b, menu }] })).toThrow(Denied)
    bad()
    bad(a.menu)
    bad({ ...b.menu, householdId: 'otra' })
    bad({ ...b.menu, profileIds: ['ana'] })
    bad({ ...b.menu, days: b.menu.days.slice(0, 7) })
    bad({ ...b.menu, days: [...b.menu.days].reverse() })
    const [first, ...rest] = b.menu.days
    const [dish, ...others] = first.dishes
    bad({ ...b.menu, days: [{ ...first, dishes: others }, ...rest] })
    for (const serving of [
      { ...dish.servings[0], profileId: 'ana' }, { ...dish.servings[0], portions: 0 },
      { ...dish.servings[0], mealId: others[0].servings[0].mealId },
    ]) {
      bad({ ...b.menu, days: [{ ...first, dishes: [{ ...dish, servings: [serving] }, ...others] }, ...rest] })
    }
    expect(() => projectHouseholdFood({ ...request, holder: { ...a, menu: undefined } })).toThrow(Denied)
    expect(() => projectHouseholdFood({ ...request, period: { start: second, days: 14 } })).toThrow(Denied)
    expect(() => projectHouseholdFood({ ...request, shared: [dinner('2028-03-13')] })).toThrow(Denied)
    expect(() => projectHouseholdFood({ ...request, absences: [
      { ...dinner('2028-02-27'), profileId: 'ana' },
    ] })).toThrow(Denied)
  })

  it('distingue lunes recurrentes y fechas puntuales y rechaza sus solapamientos', () => {
    const { a, b } = setup(fortnight)
    const base = { profileIds: ['ana', 'bea'], slots: ['Cena'] }
    const recurring = { ...base, weekdays: [0] }
    const dated = { ...base, dates: [second] }
    const input = { period: fortnight, profiles: [a.profile, b.profile] }
    const menu = planMenu({ ...input, shared: [recurring] })
    expect(menu.days.filter(day => day.dishes.some(dish => dish.cooking === 'shared'))
      .map(day => day.date)).toEqual([start, second])
    expect(() => planMenu({ ...input, shared: [recurring, dated] })).toThrow(/dos veces/)
    expect(() => planMenu({ ...input, shared: [{ ...base, dates: ['2028-03-13'] }] })).toThrow(/fechas/)
  })
})
