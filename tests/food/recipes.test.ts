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
})
