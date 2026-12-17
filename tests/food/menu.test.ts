import { describe, expect, it } from 'vitest'
import { dailyMeals } from '../../src/domain/menu'
import {
  changePortions, dishAlternatives, menuWeek, planMenu, profileMenu, replaceDish,
  type Exclusion, type FoodProfile, type MenuPeriod,
} from '../../src/food'
import { first, other, second, together, week } from './fixtures'

describe('Menú del calendario', () => {
  it.each([
    [{ start: '2026-12-28', days: 7 }, '2026-12-28', '2027-01-03', 7],
    [{ start: '2028-02-23', days: 14 }, '2028-02-23', '2028-03-07', 14],
    [{ month: '2027-02' }, '2027-02-01', '2027-02-28', 28],
    [{ month: '2028-02' }, '2028-02-01', '2028-02-29', 29],
    [{ month: '2026-11' }, '2026-11-01', '2026-11-30', 30],
    [{ month: '2027-01' }, '2027-01-01', '2027-01-31', 31],
  ] as const)('cubre %j, incluidos descansos', (period, start, end, count) => {
    const menu = planMenu({ period, profiles: [first] })
    const days = profileMenu(menu, first.id)
    expect(days).toHaveLength(count)
    expect(days[0].date).toBe(start)
    expect(days.at(-1)?.date).toBe(end)
    expect(new Set(days.flatMap(day => day.meals.map(item => item.id))).size).toBe(count * 5)
    for (const [i, day] of days.entries()) {
      const base = dailyMeals({ diet: first.diet, allergies: ['Ninguna'] }, `p1-${day.date}`, i)
      expect(day.meals).toMatchObject(base)
    }
  })

  it.each([{ month: '2027-13' }, { start: '2027-02-29', days: 7 }, { start: '2027-01-01', days: 15 }])(
    'rechaza períodos inválidos %j', period => {
      expect(() => planMenu({ period: period as MenuPeriod, profiles: [first] })).toThrow()
    })

  it('consulta una semana de lunes a domingo sin reemplazar platos elegidos', () => {
    const original = planMenu({ period: { month: '2027-01' }, profiles: [first] })
    expect(menuWeek(original, '2027-01-03').days).toHaveLength(3)
    const meal = profileMenu(original, first.id)[4].meals[0]
    const next = replaceDish(original, [first], meal.id, 'Casabe con aguacate')
    const days = menuWeek(next, '2027-01-10').days
    expect(days.map(day => day.date)).toEqual(original.days.slice(3, 10).map(day => day.date))
    expect(days[1].dishes[0].title).toBe('Casabe con aguacate')
    expect(days[0]).toBe(original.days[3])
    expect(original.days[4].dishes[0].title).toBe(meal.title)
  })
})

describe('Cocina y preferencias', () => {
  it('comparte solo las cenas de lunes a viernes con porciones privadas y compatibles', () => {
    const profiles = [first, { ...second, diet: 'Vegana', allergies: ['Gluten', 'Nueces'] }]
    const shared = [{ ...together, weekdays: [0, 1, 2, 3, 4], slots: ['Cena'] }]
    const menu = planMenu({ profiles, period: week, shared })
    const one = profileMenu(menu, first.id)
    const two = profileMenu(menu, second.id)
    expect(one.flatMap(day => day.meals.filter(item => item.cooking === 'shared'))).toHaveLength(5)
    expect(JSON.stringify(two)).not.toMatch(/huevo|leche|pollo|trucha|trigo|nueces|p1|allergies/i)
    for (let i = 0; i < 5; i++) {
      expect(one[i].meals[4]).toMatchObject({ title: two[i].meals[4].title, cooking: 'shared', portions: 1 })
      expect(two[i].meals[4].portions).toBe(1.5)
    }
    const id = one[0].meals[4].id
    expect(() => replaceDish(menu, profiles, id, 'Pollo con arroz')).toThrow(/compatible/)
    expect(() => dishAlternatives(menu, [first], id)).toThrow(/participante/)
    const alternative = dishAlternatives(menu, profiles, id)[0]
    const changed = changePortions(replaceDish(menu, profiles, id, alternative.title), id, 0.75)
    expect(profileMenu(changed, first.id)[0].meals[4].portions).toBe(0.75)
    expect(profileMenu(changed, second.id)[0].meals[4]).toMatchObject({ title: alternative.title, portions: 1.5 })
    expect(changed.days[1]).toBe(menu.days[1])
  })

  it('pausa el huevo del miércoles al domingo y conserva el resto del mes y las otras casas', () => {
    const from = '2026-12-16'
    const pause: Exclusion = { kind: 'ingredient', name: 'Huevo', duration: 'week', from }
    const profiles = [first, second]
    const request = { period: { month: '2026-12' }, profiles, shared: [together] }
    let original = planMenu(request)
    for (const day of profileMenu(original, first.id).slice(14, 21)) {
      const breakfast = day.meals[0]
      if (breakfast.title !== 'Huevos con tomate') {
        original = replaceDish(original, profiles, breakfast.id, 'Huevos con tomate')
      }
    }
    const updated = [{ ...first, exclusions: [pause] }, second]
    const next = planMenu({ ...request, profiles: updated }, original)
    const one = profileMenu(next, first.id)
    const two = profileMenu(next, second.id)
    expect(one[14].meals[0].ingredients).toContain('huevo')
    for (const i of [15, 16, 17, 18, 19]) {
      expect(one[i].meals.flatMap(item => item.ingredients)).not.toContain('huevo')
      expect(two[i].meals[0].ingredients).not.toContain('huevo')
      expect(() => replaceDish(next, updated, two[i].meals[0].id, 'Huevos con tomate')).toThrow()
    }
    const lunch = two[15].meals[2]
    expect([lunch, ...dishAlternatives(next, updated, lunch.id)].some(item => item.ingredients.includes('huevo'))).toBe(true)
    expect(menuWeek(next, '2026-12-21').days[0].dishes[0].ingredients).toContain('huevo')
    expect(next.days.slice(20)).toEqual(original.days.slice(20))
    const separate = planMenu({ period: { start: from, days: 7 }, profiles: [other] })
    expect(separate.days[0].dishes[0].ingredients).toContain('huevo')
  })

  it('una pausa vencida no anula alergias, indicaciones, intolerancias ni exclusiones permanentes', () => {
    const profile: FoodProfile = {
      ...first, allergies: ['Huevo'], intolerances: ['leche'], professionalAvoid: ['tomate'],
      exclusions: [
        { kind: 'ingredient', name: 'huevo', duration: 'week', from: '2026-12-23' },
        { kind: 'ingredient', name: 'Nueces', duration: 'permanent', from: '2026-12-22' },
      ],
    }
    const menu = planMenu({ profiles: [profile], period: { month: '2027-01' } })
    const meals = profileMenu(menu, profile.id).flatMap(day => day.meals)
    const alternatives = meals.slice(0, 5).flatMap(meal => dishAlternatives(menu, [profile], meal.id))
    const names = [...meals, ...alternatives].flatMap(item => item.ingredients)
    expect(names.join(',')).not.toMatch(/huevo|leche|nueces|tomate/)
  })

  it('descartar un plato deja disponibles sus ingredientes en otras recetas', () => {
    const profile: FoodProfile = { ...first, exclusions: [
      { kind: 'dish', name: 'Huevos con tomate', duration: 'permanent', from: '2026-12-01' },
    ] }
    const menu = planMenu({ profiles: [profile], period: week })
    expect(menu.days.flatMap(day => day.dishes.map(dish => dish.title))).not.toContain('Huevos con tomate')
    expect(menu.days[0].dishes[4].ingredients).toContain('huevo')
  })

  it('ofrece preparaciones separadas si no hay opción común, sin saltar restricciones', () => {
    const limited = { ...first, professionalAvoid: [
      'avena', 'plátano verde', 'aguacate', 'yuca', 'mango', 'yautía', 'harina de maíz', 'nueces',
    ] }
    const profiles = [limited, { ...second, allergies: ['Huevo'] }]
    const menu = planMenu({ profiles, period: week, shared: [together] })
    expect(menu.days[0].dishes.slice(0, 2).map(dish => dish.cooking)).toEqual(['separate', 'separate'])
    expect(profileMenu(menu, second.id)[0].meals[0].ingredients).not.toContain('huevo')
    expect(() => planMenu({ period: week, profiles: [{ ...limited, allergies: ['Huevo'] }] })).toThrow(/Sin opciones/)
  })

  it('rechaza cruces de hogar, duplicados, reglas inconsistentes y datos desconocidos', () => {
    const request = { period: week, profiles: [first, second] }
    expect(() => planMenu({ ...request, profiles: [first, other] })).toThrow(/hogar/)
    expect(() => planMenu({ ...request, profiles: [first, first] })).toThrow(/hogar/)
    expect(() => planMenu({ ...request, shared: [together, together] })).toThrow(/dos veces/)
    expect(() => planMenu({ ...request, shared: [{ ...together, profileIds: ['p1', 'p3'] }] })).toThrow()
    expect(() => planMenu({ ...request, profiles: [{ ...first, diet: 'Sin validar' }] })).toThrow()
    expect(() => planMenu({ ...request, profiles: [{ ...first, professionalAvoid: ['desconocido'] }] })).toThrow()
    expect(() => planMenu({ ...request, profiles: [{ ...first, portions: NaN }] })).toThrow()
    expect(() => profileMenu(planMenu(request), other.id)).toThrow()
  })
})
