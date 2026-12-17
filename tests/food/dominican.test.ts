import { describe, expect, it } from 'vitest'
import { choices } from '../../src/contracts'
import { dailyMeals, foodGroups, mealAlternatives } from '../../src/domain/menu'
import {
  changePortions, dishAlternatives, planMenu, plannedDraft, profileMenu, recipeAmounts, replaceDish,
  shoppingList, type FoodProfile,
} from '../../src/food'
import { matchesRecipe, profileRules } from '../../src/food/catalog'
import { recipeGuide } from '../../src/food/recipes'
import { demoFoodAgenda, demoHouseholdId } from '../../src/food/snapshot'
import { generatePlan } from '../../src/domain/plan'
import { example } from '../domain/example'
import { first, second, together, week } from './fixtures'

const catalog = dailyMeals(example, 'demo', 0).map(meal => [meal, ...mealAlternatives(example, meal)])
const all = catalog.flat()
const fruits = new Map([
  ['manzana', 1], ['piña', 120], ['lechosa', 120], ['guineo maduro', 1], ['mandarina', 1],
  ['uvas', 80], ['mango', 100], ['melón', 120], ['sandía', 150], ['naranja', 1], ['pera', 1],
])

describe('Menú dominicano de la semana', () => {
  it('incluye todos los ingredientes seleccionables una sola vez y con cantidades para comprar', () => {
    const groups = foodGroups()
    const names = Object.values(groups).flat()
    expect(names.length).toBe(new Set(names).size)
    expect(names.every(name => name === name.trim().toLowerCase().normalize('NFC'))).toBe(true)
    expect(new Set(names)).toEqual(new Set(all.flatMap(meal => meal.ingredients)))
    expect(JSON.stringify(all)).not.toMatch(/palta|banana|quinua|frijoles|camote|zapallo|papaya|tofu|trucha/i)
    for (const dish of all) {
      expect(recipeGuide(dish.title)).toBeDefined()
      expect(recipeAmounts(dish, 1).every(item => item.quantity > 0)).toBe(true)
    }
    groups['Frutas'].length = 0
    expect(foodGroups()['Frutas']).toContain('lechosa')
  })

  it('da cinco comidas por día, con víveres y platos locales en la semana predeterminada', () => {
    const menu = planMenu({ profiles: [first], period: week })
    expect(menu.days).toHaveLength(7)
    expect(menu.days.every(day => new Set(day.dishes.map(dish => dish.title)).size === 5)).toBe(true)
    const titles = menu.days.flatMap(day => day.dishes.map(d => d.title))
    expect(titles).toEqual(expect.arrayContaining([
      'Moro de guandules', 'Mangú con cebolla', 'Avena con manzana', 'Casabe con aguacate',
    ]))
    const { general } = shoppingList(menu, { householdId: first.householdId })
    expect(general.map(item => item.ingredient)).toEqual(expect.arrayContaining([
      'guineo maduro', 'guineíto verde', 'plátano verde', 'lechosa', 'auyama', 'yautía', 'batata',
      'habichuelas', 'aguacate', 'casabe', 'guandules', 'avena',
    ]))
  })

  it.each([1, 3])('ofrece una sola fruta por merienda y una medida clara en el turno %i', index => {
    for (const meal of catalog[index]) {
      expect(meal.ingredients).toHaveLength(1)
      const [name] = meal.ingredients
      const quantity = fruits.get(name)
      expect(quantity).toBeDefined()
      const unit = quantity === 1 ? 'unidad' : 'g'
      expect(recipeAmounts(meal, 1)).toEqual([{ ingredient: name, quantity, unit }])
      const measure = quantity === 1 ? '1 ' + name : quantity + ' g de ' + name
      expect(recipeGuide(meal.title)?.steps.join(' ')).toContain(measure)
    }
  })

  it.each(choices.diet)('rota las once frutas cada semana con dieta %s y las alergias del cuestionario', diet => {
    const allergies = choices.allergies.filter(name => name !== 'Ninguna')
    const profile = { ...first, diet, allergies }
    const menu = planMenu({ period: { start: '2026-12-28', days: 14 }, profiles: [profile] })
    const days = profileMenu(menu, profile.id)
    for (const start of [0, 7]) {
      const snacks = days.slice(start, start + 7).map(({ meals }) => [meals[1], meals[3]])
      expect(snacks.every(([am, pm]) => am.title !== pm.title)).toBe(true)
      expect(new Set(snacks.flat().flatMap(meal => meal.ingredients))).toEqual(new Set(fruits.keys()))
      for (const index of [0, 1]) expect(new Set(snacks.map(pair => pair[index].title)).size).toBe(7)
    }
  })

  it.each([false, true])('rota todas las frutas permitidas en cada turno con exclusiones y cocina compartida %s', shared => {
    const limited: FoodProfile = {
      ...second, intolerances: ['manzana', 'mandarina'],
      exclusions: [
        { kind: 'ingredient', name: 'piña', from: '2026-12-28', duration: 'week' },
        { kind: 'dish', name: 'Uvas', from: '2026-12-28', duration: 'permanent' },
      ],
    }
    const profiles = shared ? [first, limited] : [limited]
    const menu = planMenu({
      period: { start: '2026-12-28', days: 14 }, profiles,
      shared: shared ? [{ ...together, slots: [catalog[1][0].slot, catalog[3][0].slot] }] : [],
    })
    const days = profileMenu(menu, limited.id)
    const allowed = new Set(['lechosa', 'guineo maduro', 'mango', 'melón', 'sandía', 'naranja', 'pera'])
    for (const index of [1, 3]) {
      const snacks = days.slice(0, 7).map(day => day.meals[index])
      expect(snacks.every(item => item.cooking === (shared ? 'shared' : 'individual'))).toBe(true)
      expect(new Set(snacks.flatMap(item => item.ingredients))).toEqual(allowed)
      const next = days[7].meals[index]
      const options = [next, ...dishAlternatives(menu, profiles, next.id)]
      expect(new Set(options.flatMap(item => item.ingredients))).toEqual(new Set([...allowed, 'piña']))
    }
    expect(days.every(day => day.meals[1].title !== day.meals[3].title)).toBe(true)
  })

  it.each([1, 3])('ajusta por separado la porción de cada fruta en la merienda %i', index => {
    const menu = planMenu({ profiles: [first], period: week })
    const current = profileMenu(menu, first.id)[0].meals[index]
    for (const option of catalog[index]) {
      const chosen = current.title === option.title ? menu : replaceDish(menu, [first], current.id, option.title)
      const changed = changePortions(chosen, current.id, 1.5)
      const [name] = option.ingredients
      const base = fruits.get(name)!
      expect(plannedDraft(changed, first.id, current.id).ingredients).toEqual([
        { ingredient: name, quantity: base * 1.5, unit: base === 1 ? 'unidad' : 'g' },
      ])
      expect(profileMenu(planMenu({ profiles: [first], period: week }, changed), first.id)[0].meals[index])
        .toMatchObject({ title: option.title, portions: 1.5 })
    }
  })

  it.each([[1, 0], [3, 0], [1, 1], [3, 1]])('ajusta compras y frescos solo para una persona en la merienda %i del día %i', (index, day) => {
    const { householdId } = first
    const menu = planMenu({
      period: week, profiles: [first, second],
      shared: [{ weekdays: [day], slots: [catalog[index][0].slot], profileIds: [first.id, second.id] }],
    })
    const before = profileMenu(menu, first.id)[day].meals
    const meal = before[index]
    const [base] = recipeAmounts(meal, 1)
    const changed = changePortions(menu, meal.id, 0.5)
    const draft = plannedDraft(changed, first.id, meal.id)
    expect(draft.ingredients).toEqual([{ ...base, quantity: base.quantity / 2 }])
    expect(profileMenu(changed, second.id)).toEqual(profileMenu(menu, second.id))
    expect(profileMenu(changed, first.id)[day].meals).toEqual(
      before.map(item => item.id === meal.id ? { ...item, portions: 0.5 } : item),
    )
    const list = shoppingList(menu, { householdId })
    const next = shoppingList(changed, { householdId })
    const amount = (items: typeof list.general) => items.find(i => i.ingredient === base.ingredient)!.quantity
    expect(amount(list.general) - amount(next.general)).toBe(base.quantity / 2)
    expect(amount(list.freshWeeks[0].items) - amount(next.freshWeeks[0].items)).toBe(base.quantity / 2)
  })

  it('filtra cada ingrediente en el plan, en los cambios y en el menú de compras', () => {
    for (const name of Object.values(foodGroups()).flat()) {
      const preferences = { ...example, dislikedFoods: [name] }
      const meals = dailyMeals(preferences, 'perfil', 0)
      const options = meals.flatMap(item => [item, ...mealAlternatives(preferences, item)])
      expect(options.flatMap(item => item.ingredients)).not.toContain(name)
      const profile = { ...first, intolerances: [name] }
      const menu = planMenu({ profiles: [profile], period: week })
      const list = shoppingList(menu, { householdId: first.householdId })
      expect(list.general.map(item => item.ingredient)).not.toContain(name)
      for (const meal of profileMenu(menu, first.id)[0].meals) {
        expect(dishAlternatives(menu, [profile], meal.id).flatMap(item => item.ingredients)).not.toContain(name)
      }
    }
  })

  it('distingue el guineo maduro del guineíto verde y del plátano del mangú', () => {
    const preferences = { ...example, dislikedFoods: ['guineo maduro'] }
    const previous = catalog[1].find(m => m.title === 'Guineo maduro')!
    const options = mealAlternatives(preferences, previous)
    expect(options.length).toBeGreaterThan(0)
    expect(options.flatMap(item => item.ingredients)).not.toContain('guineo maduro')
    const breakfasts = mealAlternatives(preferences, catalog[0][0]).flatMap(m => m.ingredients)
    expect(breakfasts).toEqual(expect.arrayContaining(['guineíto verde', 'plátano verde']))
  })

  it('mantiene la selección del cuestionario durante los siete días y en cada alternativa', () => {
    const answers = { ...example, dislikedFoods: ['yuca', 'guineo maduro', 'leche', 'habichuelas'] }
    const saved = structuredClone(answers)
    const plan = generatePlan('demo', answers, 1, new Date(2028, 1, 29, 12))
    const dishes = plan.days.flatMap(d => d.meals.flatMap(m => [m, ...mealAlternatives(answers, m)]))
    const ingredients = new Set(dishes.flatMap(item => item.ingredients))
    for (const name of [...answers.dislikedFoods, 'casabe', 'yogur de leche']) {
      expect(ingredients.has(name)).toBe(false)
    }
    expect(ingredients.has('guineíto verde')).toBe(true)
    expect(answers).toEqual(saved)
  })

  it('avisa si se agota un turno, sin reintroducir una fruta descartada', () => {
    const preferences = { ...example, dislikedFoods: [...fruits.keys()] }
    expect(() => dailyMeals(preferences, 'demo', 0)).toThrow(/Sin opciones compatibles para Merienda/)
    expect(() => mealAlternatives(preferences, catalog[3][0])).toThrow(/Sin opciones compatibles para Merienda/)
    expect(() => planMenu({ profiles: [{ ...first, intolerances: [...fruits.keys()] }], period: week }))
      .toThrow(/Sin opciones compatibles para Merienda/)
  })

  it('mantiene las alergias y la dieta en los cambios, el menú extendido y la validación del perfil', () => {
    const allergies = ['Gluten', 'Leche', 'Nueces', 'Huevo']
    const preferences = { diet: 'Vegana', allergies, dislikedFoods: ['lechosa', 'yuca'] }
    const profile = { ...first, ...preferences, intolerances: preferences.dislikedFoods }
    const rules = profileRules(profile)
    const blocked = ['pollo', 'pescado', 'avena', 'pan de trigo', 'pasta de trigo', 'leche',
      'yogur de leche', 'nueces', 'huevo', 'lechosa', 'yuca', 'casabe']
    for (const ingredient of blocked) expect(rules.restricted(ingredient)).toBe(true)
    const menu = planMenu({ profiles: [profile], period: { month: '2028-02' } })
    const offered = dailyMeals(preferences, 'demo', 0).flatMap(m => [m, ...mealAlternatives(preferences, m)])
    for (const dish of [...offered, ...menu.days.flatMap(d => d.dishes)]) {
      expect(dish.ingredients.some(name => blocked.includes(name))).toBe(false)
    }
  })

  it('lee el plan guardado con sus ingredientes exactos sin ofrecer opciones retiradas', () => {
    const profile = { id: 'demo', name: 'Perfil ficticio', email: 'demo@example.test' }
    const active = generatePlan(profile.id, example, 1, new Date(2028, 1, 29, 12))
    const old = { title: 'Arepa con palta', ingredients: ['maíz', 'palta', 'tomate'] }
    Object.assign(active.days[0].meals[0], old)
    const snapshot = { profile, active, revision: 2, answers: example, step: 0 }
    const owner = { ...first, id: profile.id, householdId: demoHouseholdId(profile.id) }
    const agenda = demoFoodAgenda(snapshot, owner)
    expect(agenda.status).toBe('ready')
    const period = { start: active.monday, days: 7 } as const
    const retained = planMenu({ profiles: [owner], period }, agenda.menu)
    const meal = profileMenu(retained, owner.id)[0].meals[0]
    expect(meal).toMatchObject(old)
    expect(dishAlternatives(retained, [owner], meal.id).map(item => item.title)).not.toContain(old.title)
    expect(shoppingList(retained, owner).general.map(item => item.ingredient)).toContain('palta')
    expect(matchesRecipe(0, { ...meal, ingredients: ['maíz', 'aguacate', 'tomate'] })).toBe(false)
    const changed = { ...owner, intolerances: ['aguacate'] }
    expect(demoFoodAgenda(snapshot, changed).days[0].meals[0].issues).toEqual(['restricted'])
    expect(planMenu({ profiles: [changed], period }, retained).days[0].dishes[0].title).not.toBe(old.title)
  })
})
