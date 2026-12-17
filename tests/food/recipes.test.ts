import { describe, expect, it } from 'vitest'
import { dailyMeals, mealAlternatives } from '../../src/domain/menu'
import { recipeGuide } from '../../src/food/recipes'

// Recorrer todos los turnos y sus reemplazos, incluidos los que no aparecen la primera semana.
const preferences = { diet: 'Variada', allergies: ['Ninguna'] }
const catalog = dailyMeals(preferences, 'demo', 0).flatMap(meal => [
  meal, ...mealAlternatives(preferences, meal),
])

// Detectar primero los nombres compuestos, por ejemplo «bebida de arroz» antes que «arroz».
// Es un control de vocabulario de la demo, no una validación de alérgenos.
const ingredients = new Set(catalog.flatMap(meal => meal.ingredients))
const vocabulary = [...ingredients, 'aceite', 'sal', 'azúcar', 'miel', 'mantequilla', 'queso', 'caldo', 'maní']
  .sort((a, b) => b.length - a.length)
  .map(name => name.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'))
const ingredientNames = new RegExp('(?<!\\p{L})(?:' + vocabulary.join('|') + ')(?!\\p{L})', 'gu')

describe('Guías de preparación de E1', () => {
  it.each(catalog)('$slot · $title', ({ title, ingredients }) => {
    const recipe = recipeGuide(title)
    expect(recipe).toBeDefined()
    const { minutes, difficulty, steps } = recipe!
    expect(Number.isSafeInteger(minutes)).toBe(true)
    expect(minutes).toBeGreaterThan(0)
    expect(['Fácil', 'Intermedia']).toContain(difficulty)
    expect(steps.length).toBeGreaterThan(1)
    for (const step of steps) expect(step.trim()).not.toBe('')

    const text = steps.join(' ').toLowerCase()
    expect(new Set(text.match(ingredientNames))).toEqual(new Set(ingredients))
  })

  it.each(['', 'constructor', '__proto__', 'Pollo', 'Batido de banana con nueces'])(
    'no atribuye una guía a un título ajeno al catálogo (%j)', title => {
      expect(recipeGuide(title)).toBeUndefined()
    },
  )

  it('protege los pasos compartidos entre consultas de un mismo plato', () => {
    const recipe = recipeGuide('Pollo con arroz')!
    expect(Reflect.set(recipe.steps, 0, 'Paso ajeno')).toBe(false)
    expect(recipeGuide('Pollo con arroz')?.steps[0]).toContain('pollo ya cocido')
  })

  it.each([
    ['Manzana', '1 manzana', '0.5 unidad de manzana', '2 unidades de manzana'],
    ['Guineo maduro', '1 guineo maduro', '0.5 unidad de guineo maduro', '2 unidades de guineo maduro'],
    ['Lechosa', '120 g de lechosa', '60 g de lechosa', '240 g de lechosa'],
    ['Uvas', '80 g de uvas', '40 g de uvas', '160 g de uvas'],
  ])('ajusta solo la indicación de servir %s para media porción y dos porciones', (title, base, half, double) => {
    const original = recipeGuide(title)!
    expect(original.steps.at(-1)).toBe(`Para una porción, sirve ${base}.`)
    for (const [portions, amount] of [[0.5, half], [2, double]] as const) {
      expect(recipeGuide(title, portions)).toEqual({
        ...original, steps: [original.steps[0], `Sirve ${amount}.`],
      })
    }
    expect(recipeGuide(title, 1)).toEqual(original)
    expect(recipeGuide(title)).toEqual(original)
  })

  it('admite porciones fraccionarias sin cambiar las demás recetas', () => {
    expect(recipeGuide('Mandarina', 1.5)?.steps.at(-1)).toBe('Sirve 1.5 unidades de mandarina.')
    expect(recipeGuide('Sandía', 1.25)?.steps.at(-1)).toBe('Sirve 187.5 g de sandía.')
    for (const title of ['Avena con manzana', 'Piña con hierbabuena', 'Pollo con arroz']) {
      expect(recipeGuide(title, 2)).toEqual(recipeGuide(title))
    }
  })

  it.each([0, -1, NaN, Infinity])('rechaza una cantidad inválida de porciones de fruta (%s)', portions => {
    expect(() => recipeGuide('Piña', portions)).toThrow(/porciones/)
  })
})
