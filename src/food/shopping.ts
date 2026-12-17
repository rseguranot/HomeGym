import type { ISODate } from '../contracts'
import { mondayOf } from './calendar'
import { key, validQuantity, type Recipe } from './catalog'
import type { Menu } from './menu'

export interface Amount {
  readonly ingredient: string
  readonly unit: 'g' | 'ml' | 'unidad'
  readonly quantity: number
}

export interface Stock {
  readonly householdId: string
  readonly profileIds?: readonly string[]
  readonly pantry?: readonly Amount[]
  readonly purchased?: readonly Amount[]
}

export interface ShoppingItem extends Amount {
  readonly fresh: boolean
  readonly covered: number
  readonly toBuy: number
}

// Medidas ficticias por ingrediente y porción para ensayar la compra.
const measures = new Map<string, { quantity: number; unit: Amount['unit']; fresh: boolean }>()
function define(unit: Amount['unit'], fresh: boolean, amounts: Record<string, number>) {
  for (const [name, quantity] of Object.entries(amounts)) measures.set(name, { unit, quantity, fresh })
}
define('g', false, {
  avena: 40, casabe: 40, guandules: 60, habichuelas: 60, 'harina de maíz': 50,
  amaranto: 40, arroz: 60, canela: 1, chía: 15, frijoles: 60, garbanzos: 60, 'harina de garbanzo': 60,
  lentejas: 60, maíz: 60, nueces: 20, 'pasta de trigo': 80, pimentón: 2, quinua: 60, 'semillas de girasol': 15,
})
define('g', true, {
  aguacate: 60, 'ají cubanela': 30, auyama: 120, batata: 150, lechosa: 120, melón: 120,
  pescado: 120, yautía: 150, yuca: 150,
  albahaca: 5, arándanos: 60, arvejas: 70, berenjena: 100, brócoli: 100, camote: 120, cebolla: 30,
  cebollín: 5, choclo: 70, espinaca: 50, hierbabuena: 4, mango: 100, menta: 4, palta: 60, 'pan de trigo': 60,
  papa: 100, papaya: 120, pepino: 80, pimiento: 80, piña: 120, pollo: 120, 'puré de garbanzo': 50,
  sandía: 150, tofu: 100, tomate: 80, trucha: 120, uvas: 80, 'yogur de leche': 120, zanahoria: 60, zapallo: 100,
})
define('unidad', true, {
  'guineo maduro': 1, 'guineíto verde': 2, naranja: 1, 'plátano verde': 1,
  banana: 1, durazno: 1, huevo: 2, limón: 0.5, mandarina: 1, manzana: 1, pera: 1, 'tortilla de maíz': 2,
})
define('ml', true, { leche: 200, 'bebida de arroz': 150 })

function measure(name: string) {
  const info = measures.get(name)
  if (!info) throw new Error('Falta la medida del ingrediente en el catálogo de compras.')
  return info
}

function rounded(value: number) {
  if (!Number.isFinite(value)) throw new Error('Cantidad fuera de rango.')
  return Number(value.toPrecision(12))
}

export function recipeAmounts(recipe: Pick<Recipe, 'ingredients'>, portions: number): Amount[] {
  if (!validQuantity(portions)) throw new Error('Revisa la cantidad de porciones.')
  return recipe.ingredients.map(ingredient => {
    const { quantity, unit } = measure(ingredient)
    return { ingredient, unit, quantity: rounded(portions * quantity) }
  })
}

function add(totals: Map<string, number>, name: string, quantity: number) {
  totals.set(name, rounded((totals.get(name) ?? 0) + quantity))
}

export function shoppingList(menu: Menu, stock: Stock) {
  const ids = stock.profileIds ?? menu.profileIds
  if (stock.householdId !== menu.householdId || !ids.length || new Set(ids).size !== ids.length ||
      ids.some(id => !menu.profileIds.includes(id))) throw new Error('Revisa quiénes compran en este hogar.')
  const remaining = new Map<string, number>()
  for (const item of [...(stock.pantry ?? []), ...(stock.purchased ?? [])]) {
    const name = key(item.ingredient)
    if (item.unit !== measure(name).unit || !Number.isFinite(item.quantity) || item.quantity < 0) {
      throw new Error('Revisa la cantidad y la unidad disponibles.')
    }
    add(remaining, name, item.quantity)
  }
  const weeks = new Map<ISODate, Map<string, number>>()
  for (const day of menu.days) {
    const monday = mondayOf(day.date)
    const week = weeks.get(monday) ?? new Map<string, number>()
    for (const dish of day.dishes) {
      const portions = dish.servings.reduce((sum, s) => ids.includes(s.profileId) ? sum + s.portions : sum, 0)
      if (!portions) continue
      for (const { ingredient, quantity } of recipeAmounts(dish, portions)) add(week, ingredient, quantity)
    }
    weeks.set(monday, week)
  }
  // Un solo recorrido cronológico alimenta ambas vistas y agota cada existencia una vez.
  const totals = new Map<string, ShoppingItem>()
  const freshWeeks = Array.from(weeks, ([monday, week]) => {
    const items: ShoppingItem[] = []
    for (const [ingredient, quantity] of week) {
      const { unit, fresh } = measure(ingredient)
      const available = remaining.get(ingredient) ?? 0
      const covered = Math.min(available, quantity)
      const toBuy = rounded(quantity - covered)
      remaining.set(ingredient, rounded(available - covered))
      if (fresh) items.push({ ingredient, unit, quantity, fresh, covered, toBuy })
      const prior = totals.get(ingredient)
      totals.set(ingredient, {
        ingredient, unit, fresh,
        quantity: rounded(quantity + (prior?.quantity ?? 0)),
        covered: rounded(covered + (prior?.covered ?? 0)),
        toBuy: rounded(toBuy + (prior?.toBuy ?? 0)),
      })
    }
    return { monday, items }
  })
  const leftovers = Array.from(remaining).filter(([, quantity]) => quantity > 0)
    .map(([ingredient, quantity]) => ({ ingredient, quantity, unit: measure(ingredient).unit }))
  return { general: [...totals.values()], freshWeeks, leftovers }
}
