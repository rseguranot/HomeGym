import { describe, expect, it } from 'vitest'
import {
  changePortions, planMenu, profileMenu, recipeAmounts, replaceDish, shoppingList,
  type Amount, type ShoppingItem,
} from '../../src/food'
import { first, other, second, together, week } from './fixtures'

const profiles = [first, second]
const stock = { householdId: first.householdId }
const chives: Amount = { ingredient: 'cebollín', unit: 'g', quantity: 80 }
const find = (items: ShoppingItem[], name = 'cebollín') => items.find(item => item.ingredient === name)

describe('Compras por hogar', () => {
  it('suma porciones y descuenta existencias una sola vez entre semanas y vistas', () => {
    let menu = planMenu({ profiles, shared: [together], period: { start: '2026-12-28', days: 14 } })
    for (const day of profileMenu(menu, first.id)) {
      const breakfast = day.meals[0]
      if (breakfast.title !== 'Huevos con tomate') {
        menu = replaceDish(menu, profiles, breakfast.id, 'Huevos con tomate')
      }
    }
    const input = { ...stock, pantry: [chives], purchased: [{ ...chives, quantity: 20 }] }
    const list = shoppingList(menu, input)
    // 14 desayunos × (1 + 1,5) porciones × 5 g. El sobrante de la primera semana pasa a la segunda.
    expect(find(list.general)).toMatchObject({ quantity: 175, covered: 100, toBuy: 75 })
    expect(list.freshWeeks.map(w => w.monday)).toEqual(['2026-12-28', '2027-01-04'])
    expect(find(list.freshWeeks[0].items)).toMatchObject({ quantity: 87.5, covered: 87.5, toBuy: 0 })
    expect(find(list.freshWeeks[1].items)).toMatchObject({ quantity: 87.5, covered: 12.5, toBuy: 75 })
    expect(find(shoppingList(menu, { ...stock, profileIds: ['p2'] }).general)?.quantity).toBe(105)
    expect(shoppingList(menu, input)).toEqual(list)
    expect(chives.quantity).toBe(80)
  })

  it('procesa semanas parciales del mes, incluye frescos en el total y conserva los no perecederos', () => {
    const menu = planMenu({ profiles, shared: [together], period: { month: '2026-11' } })
    const { general, freshWeeks } = shoppingList(menu, { ...stock, pantry: [chives] })
    expect(freshWeeks.map(week => week.monday)).toEqual([
      '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30',
    ])
    expect(find(general, 'arroz')?.fresh).toBe(false)
    const weekly = freshWeeks.flatMap(week => week.items)
    expect(weekly.every(item => item.fresh)).toBe(true)
    expect(new Set(general.map(item => item.ingredient)).size).toBe(general.length)
    for (const item of general) {
      const matches = weekly.filter(line => line.ingredient === item.ingredient)
      expect(item.quantity).toBeCloseTo(item.covered + item.toBuy)
      if (!item.fresh) expect(matches).toHaveLength(0)
      else for (const key of ['quantity', 'covered', 'toBuy'] as const) {
        expect(matches.reduce((sum, line) => sum + line[key], 0)).toBeCloseTo(item[key])
      }
    }
  })

  it('actualiza ambas vistas al cambiar porciones o plato y mantiene sobrantes de lo comprado', () => {
    const menu = planMenu({ profiles, shared: [together], period: week })
    const meal = profileMenu(menu, first.id)[0].meals[0]
    const input = { ...stock, purchased: [{ ...chives, quantity: 10 }] }
    const original = shoppingList(menu, input)
    expect(find(original.general)).toMatchObject({ quantity: 12.5, covered: 10, toBuy: 2.5 })
    const adjusted = changePortions(menu, meal.id, 0.5)
    expect(find(shoppingList(adjusted, input).freshWeeks[0].items)?.toBuy).toBe(0)
    const swapped = replaceDish(adjusted, profiles, meal.id, 'Quinua con manzana')
    const next = shoppingList(swapped, input)
    expect(find(next.general)).toBeUndefined()
    expect(find(next.freshWeeks[0].items)).toBeUndefined()
    expect(next.leftovers).toEqual(input.purchased)
    expect(find(next.general, 'manzana')?.quantity).toBe(find(original.general, 'manzana')!.quantity + 2)
    expect(recipeAmounts(meal, 1)[0]).toEqual({ ingredient: 'huevo', quantity: 2, unit: 'unidad' })
  })

  it('rechaza despensa ajena, mezclar perfiles, cantidades inválidas y unidades incompatibles', () => {
    const menu = planMenu({ profiles, period: week })
    expect(() => shoppingList(menu, { householdId: other.householdId })).toThrow(/hogar/)
    expect(() => shoppingList(menu, { ...stock, profileIds: [first.id, other.id] })).toThrow(/hogar/)
    expect(() => shoppingList(menu, { ...stock, pantry: [{ ...chives, unit: 'ml' }] })).toThrow(/unidad/)
    expect(() => shoppingList(menu, { ...stock, pantry: [{ ...chives, quantity: -1 }] })).toThrow()
    expect(() => shoppingList(menu, { ...stock, purchased: [{ ...chives, quantity: NaN }] })).toThrow()
    expect(() => changePortions(menu, 'p1-2026-12-28-m0', 0)).toThrow()
  })
})
