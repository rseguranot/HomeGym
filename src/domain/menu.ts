import type { Answers, Meal } from '../contracts'
import { choices } from '../contracts'

type Allergen = Exclude<typeof choices.allergies[number], 'Ninguna'>
interface Dish {
  title: string
  ingredients: string[]
  allergens?: Allergen[]
  meat?: boolean
}

// Catálogo ficticio. Cada grupo tiene al menos siete platos vegetales sin
// los cuatro alérgenos de la demo, incluso si se excluyen todos a la vez.
const breakfasts: Dish[] = [
  { title: 'Huevos con tomate', ingredients: ['huevo', 'tomate', 'cebollín'], allergens: ['Huevo'] },
  { title: 'Quinua con manzana', ingredients: ['quinua', 'manzana', 'canela'] },
  { title: 'Yogur con durazno', ingredients: ['yogur de leche', 'durazno'], allergens: ['Leche'] },
  { title: 'Arepa con palta', ingredients: ['maíz', 'palta', 'tomate'] },
  { title: 'Tostadas con nueces', ingredients: ['pan de trigo', 'nueces', 'banana'], allergens: ['Gluten', 'Nueces'] },
  { title: 'Arroz con pera y canela', ingredients: ['arroz', 'pera', 'canela'] },
  { title: 'Tortilla de garbanzo', ingredients: ['harina de garbanzo', 'espinaca', 'cebolla'] },
  { title: 'Chía con mango', ingredients: ['chía', 'bebida de arroz', 'mango'] },
  { title: 'Camote con frijoles', ingredients: ['camote', 'frijoles', 'palta'] },
  { title: 'Amaranto con papaya', ingredients: ['amaranto', 'papaya', 'banana'] },
]

const snacks: Dish[] = [
  { title: 'Manzana con nueces', ingredients: ['manzana', 'nueces'], allergens: ['Nueces'] },
  { title: 'Piña con hierbabuena', ingredients: ['piña', 'hierbabuena'] },
  { title: 'Bastones de zanahoria', ingredients: ['zanahoria', 'puré de garbanzo', 'limón'] },
  { title: 'Batido de banana', ingredients: ['leche', 'banana', 'canela'], allergens: ['Leche'] },
  { title: 'Uvas y mandarina', ingredients: ['uvas', 'mandarina'] },
  { title: 'Pepino con limón', ingredients: ['pepino', 'limón'] },
  { title: 'Papaya y semillas', ingredients: ['papaya', 'semillas de girasol'] },
  { title: 'Durazno con arándanos', ingredients: ['durazno', 'arándanos'] },
  { title: 'Garbanzos crujientes', ingredients: ['garbanzos', 'pimentón'] },
  { title: 'Sandía con menta', ingredients: ['sandía', 'menta'] },
]

const mains: Dish[] = [
  { title: 'Pollo con arroz', ingredients: ['pollo', 'arroz', 'zanahoria'], meat: true },
  { title: 'Guiso de lentejas', ingredients: ['lentejas', 'papa', 'tomate', 'cebolla'] },
  { title: 'Pasta con tomate', ingredients: ['pasta de trigo', 'tomate', 'albahaca'], allergens: ['Gluten'] },
  { title: 'Quinua con garbanzos', ingredients: ['quinua', 'garbanzos', 'pepino', 'limón'] },
  { title: 'Trucha con papas', ingredients: ['trucha', 'papa', 'limón'], meat: true },
  { title: 'Tortilla de espinaca', ingredients: ['huevo', 'espinaca', 'papa'], allergens: ['Huevo'] },
  { title: 'Arroz con frijoles', ingredients: ['arroz', 'frijoles', 'pimiento', 'palta'] },
  { title: 'Pimientos rellenos', ingredients: ['pimiento', 'quinua', 'choclo', 'lentejas'] },
  { title: 'Sopa de zapallo y garbanzos', ingredients: ['zapallo', 'garbanzos', 'cebolla'] },
  { title: 'Salteado de tofu', ingredients: ['tofu', 'brócoli', 'arroz', 'zanahoria'] },
  { title: 'Tacos de frijoles', ingredients: ['tortilla de maíz', 'frijoles', 'tomate', 'palta'] },
  { title: 'Ensalada de papa y arvejas', ingredients: ['papa', 'arvejas', 'zanahoria', 'limón'] },
  { title: 'Berenjena con lentejas', ingredients: ['berenjena', 'lentejas', 'tomate'] },
]

const slots = [
  ['Desayuno', breakfasts, 0],
  ['Merienda de la mañana', snacks, 0],
  ['Almuerzo', mains, 0],
  ['Merienda de la tarde', snacks, 4],
  ['Cena', mains, 5],
] as const

type Preferences = Pick<Answers, 'allergies' | 'diet'>

function compatible(dishes: Dish[], preferences: Preferences) {
  return dishes.filter(dish => {
    if (dish.meat && preferences.diet !== 'Variada') return false
    return !dish.allergens?.some(allergen =>
      preferences.allergies.includes(allergen) ||
      (preferences.diet === 'Vegana' && (allergen === 'Huevo' || allergen === 'Leche')),
    )
  })
}

function meal(id: string, slot: string, dish: Dish): Meal {
  return { id, slot, title: dish.title, ingredients: [...dish.ingredients] }
}

export function dailyMeals(preferences: Preferences, dayId: string, index: number): Meal[] {
  return slots.map(([slot, dishes, offset], position) => {
    const options = compatible(dishes, preferences)
    return meal(`${dayId}-m${position}`, slot, options[(index + offset) % options.length]!)
  })
}

export function mealAlternatives(preferences: Preferences, current: Meal): Meal[] {
  const slot = slots.find(([label]) => label === current.slot)
  if (!slot) return []
  const options = compatible(slot[1], preferences)
  const index = options.findIndex(dish => dish.title === current.title)
  if (index < 0) return []
  return [...options.slice(index + 1), ...options.slice(0, index)]
    .map(dish => meal(current.id, current.slot, dish))
}
