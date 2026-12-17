import type { Answers, Meal } from '../contracts'
import { choices } from '../contracts'
import { PlannerError } from './questionnaire'

type Allergen = Exclude<typeof choices.allergies[number], 'Ninguna'>
interface Dish {
  title: string
  ingredients: string[]
  allergens?: Allergen[]
  meat?: boolean
}

// Catálogo de prueba. Para la alergia al gluten se excluye también la avena
// del catálogo, que no tiene certificación. Se mantienen siete opciones por turno
// incluso para el menú vegano con las cuatro alergias de la demostración.
const breakfasts: Dish[] = [
  { title: 'Huevos con tomate', ingredients: ['huevo', 'tomate', 'cebollín'], allergens: ['Huevo'] },
  { title: 'Avena con manzana', ingredients: ['avena', 'manzana', 'canela'], allergens: ['Gluten'] },
  { title: 'Mangú con cebolla', ingredients: ['plátano verde', 'cebolla'] },
  { title: 'Casabe con aguacate', ingredients: ['casabe', 'aguacate', 'tomate'] },
  { title: 'Guineítos verdes con huevo', ingredients: ['guineíto verde', 'huevo', 'cebolla'], allergens: ['Huevo'] },
  { title: 'Batata con aguacate', ingredients: ['batata', 'aguacate'] },
  { title: 'Yuca con cebolla', ingredients: ['yuca', 'cebolla', 'limón'] },
  { title: 'Chía con mango', ingredients: ['chía', 'mango'] },
  { title: 'Yautía con tomate', ingredients: ['yautía', 'tomate', 'cebolla'] },
  { title: 'Harina de maíz con canela', ingredients: ['harina de maíz', 'canela'] },
  { title: 'Pan con nueces', ingredients: ['pan de trigo', 'nueces', 'guineo maduro'], allergens: ['Gluten', 'Nueces'] },
  { title: 'Avena con leche', ingredients: ['avena', 'leche', 'canela'], allergens: ['Leche', 'Gluten'] },
  { title: 'Yogur con mango', ingredients: ['yogur de leche', 'mango'], allergens: ['Leche'] },
]

// Una sola fruta por merienda. La medida de cada porción está en el catálogo de compras.
const snacks: Dish[] = [
  { title: 'Manzana', ingredients: ['manzana'] },
  { title: 'Piña', ingredients: ['piña'] },
  { title: 'Lechosa', ingredients: ['lechosa'] },
  { title: 'Guineo maduro', ingredients: ['guineo maduro'] },
  { title: 'Mandarina', ingredients: ['mandarina'] },
  { title: 'Uvas', ingredients: ['uvas'] },
  { title: 'Mango', ingredients: ['mango'] },
  { title: 'Melón', ingredients: ['melón'] },
  { title: 'Sandía', ingredients: ['sandía'] },
  { title: 'Naranja', ingredients: ['naranja'] },
  { title: 'Pera', ingredients: ['pera'] },
]

const mains: Dish[] = [
  { title: 'Pollo con arroz', ingredients: ['pollo', 'arroz', 'zanahoria'], meat: true },
  { title: 'Guiso de lentejas', ingredients: ['lentejas', 'papa', 'tomate', 'cebolla'] },
  { title: 'Pasta con tomate', ingredients: ['pasta de trigo', 'tomate', 'albahaca'], allergens: ['Gluten'] },
  { title: 'Moro de guandules', ingredients: ['arroz', 'guandules', 'cebolla', 'ají cubanela'] },
  { title: 'Pescado con yuca', ingredients: ['pescado', 'yuca', 'limón'], meat: true },
  { title: 'Tortilla de espinaca', ingredients: ['huevo', 'espinaca', 'papa'], allergens: ['Huevo'] },
  { title: 'Arroz con habichuelas', ingredients: ['arroz', 'habichuelas', 'auyama', 'aguacate'] },
  { title: 'Berenjena guisada con arroz', ingredients: ['berenjena', 'tomate', 'cebolla', 'arroz'] },
  { title: 'Crema de auyama con casabe', ingredients: ['auyama', 'cebolla', 'casabe'] },
  { title: 'Pollo guisado con yautía', ingredients: ['pollo', 'tomate', 'ají cubanela', 'yautía'], meat: true },
  { title: 'Guineítos verdes con habichuelas', ingredients: ['guineíto verde', 'habichuelas', 'cebolla'] },
  { title: 'Batata con guandules', ingredients: ['batata', 'guandules', 'ají cubanela'] },
  { title: 'Berenjena con lentejas', ingredients: ['berenjena', 'lentejas', 'tomate'] },
]

// Cada llamada entrega listas nuevas para que el cuestionario pueda ordenarlas.
export function foodGroups(): Record<string, string[]> {
  return {
    'Víveres': ['plátano verde', 'guineíto verde', 'yuca', 'yautía', 'batata', 'papa'],
    'Frutas': ['guineo maduro', 'lechosa', 'mango', 'piña', 'melón', 'sandía', 'mandarina', 'manzana', 'uvas', 'naranja', 'pera', 'limón'],
    'Vegetales': ['aguacate', 'ají cubanela', 'auyama', 'berenjena', 'cebolla', 'espinaca', 'tomate', 'zanahoria'],
    'Cereales, pan y casabe': ['arroz', 'avena', 'casabe', 'harina de maíz', 'pan de trigo', 'pasta de trigo'],
    'Legumbres': ['guandules', 'habichuelas', 'lentejas'],
    'Pollo, pescado y huevo': ['pollo', 'pescado', 'huevo'],
    'Lácteos': ['leche', 'yogur de leche'],
    'Nueces y semillas': ['nueces', 'chía'],
    'Hierbas y especias': ['albahaca', 'canela', 'cebollín'],
  }
}

const slots = [
  ['Desayuno', breakfasts, 0],
  ['Merienda de la mañana', snacks, 0],
  ['Almuerzo', mains, 0],
  ['Merienda de la tarde', snacks, 4],
  ['Cena', mains, 5],
] as const

type Preferences = Pick<Answers, 'allergies' | 'diet' | 'dislikedFoods'>

function compatible([slot, dishes]: typeof slots[number], preferences: Preferences) {
  const avoid = new Set(preferences.dislikedFoods)
  if (avoid.has('leche')) avoid.add('yogur de leche')
  if (avoid.has('yuca')) avoid.add('casabe')
  const options = dishes.filter(dish => {
    if (dish.meat && preferences.diet !== 'Variada') return false
    if (dish.ingredients.some(name => avoid.has(name))) return false
    return !dish.allergens?.some(allergen =>
      preferences.allergies.includes(allergen) ||
      (preferences.diet === 'Vegana' && (allergen === 'Huevo' || allergen === 'Leche')),
    )
  })
  if (!options.length) {
    throw new PlannerError(`Sin opciones compatibles para ${slot}. Revisa los alimentos que prefieres evitar.`)
  }
  return options
}

function meal(id: string, slot: string, dish: Dish): Meal {
  return { id, slot, title: dish.title, ingredients: [...dish.ingredients] }
}

export function dailyMeals(preferences: Preferences, dayId: string, index: number): Meal[] {
  const used = new Set<string>()
  return slots.map((entry, position) => {
    const [slot, , offset] = entry
    const options = compatible(entry, preferences)
    const start = (index + offset) % options.length
    const dish = [...options.slice(start), ...options.slice(0, start)]
      .find(option => !used.has(option.title)) ?? options[start]
    used.add(dish.title)
    return meal(`${dayId}-m${position}`, slot, dish)
  })
}

export function mealAlternatives(preferences: Preferences, current: Meal): Meal[] {
  const slot = slots.find(([label]) => label === current.slot)
  if (!slot) return []
  const options = compatible(slot, preferences)
  const index = options.findIndex(dish => dish.title === current.title)
  // Una comida anterior o recién descartada puede cambiarse por una opción vigente.
  const others = index < 0 ? options : [...options.slice(index + 1), ...options.slice(0, index)]
  return others.map(dish => meal(current.id, current.slot, dish))
}
