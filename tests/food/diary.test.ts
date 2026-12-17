import { describe, expect, it } from 'vitest'
import {
  confirmMeal, emptyDiary, foodDay, plannedDraft, planMenu, profileMenu, removeMeal, replaceDish, reviewMeal,
  type MealDraft,
} from '../../src/food'
import { first, second, together, week } from './fixtures'

const menu = planMenu({ period: week, profiles: [first, second], shared: [together] })
const diary = emptyDiary(first.id)
const today = menu.days[0].date
const breakfast = profileMenu(menu, first.id)[0].meals[0]
const draft = plannedDraft(menu, first.id, breakfast.id)
// Valores arbitrarios para probar la aritmética. No se asignan calorías al catálogo.
const ready: MealDraft = { ...draft, ingredientsVerified: true, estimatedKcal: 100 }

describe('Revisión individual y consumo', () => {
  it('consultar, planificar y sustituir nunca registra. Las dos personas confirman por separado', () => {
    const other = emptyDiary(second.id)
    const changed = replaceDish(menu, [first, second], breakfast.id, 'Casabe con aguacate')
    const review = reviewMeal(diary, first, ready)
    expect(review.projectedKcal).toBe(100)
    expect(confirmMeal(diary, first, review, false)).toBe(diary)
    expect(foodDay(diary, changed, today).entries).toEqual([])
    const saved = confirmMeal(diary, first, review, true)
    expect(confirmMeal(saved, first, review, true)).toBe(saved)
    const day = foodDay(saved, changed, today)
    expect(day.planned[0].title).toBe('Casabe con aguacate')
    expect(day.entries).toEqual([ready])
    expect(day.estimatedKcal).toBe(100)
    expect(day.remainingKcal).toBeUndefined()
    expect(day.pending).toHaveLength(4)
    expect(foodDay(other, changed, today).pending).toHaveLength(5)
    const secondId = profileMenu(menu, second.id)[0].meals[0].id
    const secondDraft = plannedDraft(menu, second.id, secondId)
    expect(secondDraft.portions).toBe(1.5)
    const checked = reviewMeal(other, second, { ...secondDraft, ingredientsVerified: true, estimatedKcal: 130 })
    expect(foodDay(confirmMeal(other, second, checked, true), menu, today).estimatedKcal).toBe(130)
    expect(diary.entries).toHaveLength(0)
    expect(other.entries).toHaveLength(0)
  })

  it('mantiene en revisión la foto con porción dudosa y el plato sin estimación ni ingredientes verificados', () => {
    expect(reviewMeal(diary, first, draft).issues).toEqual(['ingredients', 'calories'])
    const photo: MealDraft = { ...ready, source: 'photo', portionUncertain: true }
    const review = reviewMeal(diary, first, photo)
    expect(review.issues).toEqual(['portion'])
    expect(review.projectedKcal).toBeUndefined()
    expect(() => confirmMeal(diary, first, review, true)).toThrow(/revisión/)
    const checked = reviewMeal(diary, first, { ...photo, portionUncertain: false, portions: 0.5, estimatedKcal: 50 })
    expect(confirmMeal(diary, first, checked, true).entries[0]).toMatchObject({ portions: 0.5, estimatedKcal: 50 })
  })

  it.each(['menu', 'voice', 'photo', 'text', 'coach'] as const)('siempre verifica las restricciones desde %s', source => {
    const restricted = { ...first, allergies: ['Huevo'] }
    const review = reviewMeal(diary, restricted, { ...ready, source })
    expect(review.issues).toEqual(['restriction'])
    expect(() => confirmMeal(diary, restricted, review, true)).toThrow()
    const validBefore = reviewMeal(diary, first, { ...ready, source })
    expect(() => confirmMeal(diary, restricted, validBefore, true)).toThrow()
    const vegan = { ...first, diet: 'Vegana' }
    const ingredients = [{ ingredient: 'pollo', quantity: 1, unit: 'g' as const }]
    expect(reviewMeal(diary, vegan, { ...ready, ingredients, source }).issues).toContain('restriction')
  })

  it.each([
    { portions: undefined }, { portions: 0 }, { portions: Infinity }, { estimatedKcal: NaN },
    { estimatedKcal: -10 }, { ingredients: [] },
    { ingredients: [{ ingredient: 'sin identificar', quantity: 1, unit: 'g' as const }] },
    { ingredients: [{ ingredient: 'huevo', quantity: -1, unit: 'unidad' as const }] },
  ])('impide confirmar datos inválidos %j', changes => {
    const review = reviewMeal(diary, first, { ...ready, ...changes })
    expect(() => confirmMeal(diary, first, review, true)).toThrow()
  })

  it('al corregir y eliminar recalcula una sola vez, conserva las otras comidas y actualiza lo pendiente', () => {
    const saved = confirmMeal(diary, first, reviewMeal(diary, first, ready), true)
    const dinner: MealDraft = { ...ready, id: 'manual', source: 'text', slot: 'Cena', estimatedKcal: 200 }
    const both = confirmMeal(saved, first, reviewMeal(saved, first, dinner), true)
    expect(foodDay(both, menu, today, 500)).toMatchObject({ estimatedKcal: 300, remainingKcal: 200 })
    const edit = reviewMeal(both, first, { ...ready, ingredients: ready.ingredients.slice(1), estimatedKcal: 75 }, 'edit')
    expect(edit.projectedKcal).toBe(275)
    const corrected = confirmMeal(both, first, edit, true)
    expect(confirmMeal(corrected, first, edit, true)).toBe(corrected)
    expect(corrected.entries).toHaveLength(2)
    expect(corrected.entries[1]).toBe(both.entries[1])
    expect(corrected.revision).toBe(3)
    const result = foodDay(corrected, menu, today, 500)
    expect(result).toMatchObject({ estimatedKcal: 275, remainingKcal: 225 })
    expect(result.pending.map(item => item.slot)).toEqual(['Merienda de la mañana', 'Almuerzo', 'Merienda de la tarde'])
    const removed = removeMeal(corrected, first.id, ready.id)
    expect(removeMeal(removed, first.id, ready.id)).toBe(removed)
    const final = foodDay(removed, menu, today, 500)
    expect(final).toMatchObject({ estimatedKcal: 200, remainingKcal: 300, entries: [dinner] })
    expect(final.pending[0]).toEqual(breakfast)
    expect(foodDay(removed, menu, menu.days[1].date).entries).toHaveLength(0)
    expect(() => confirmMeal(removed, first, edit, true)).toThrow(/cambió/)
    expect(saved.entries).toEqual([ready])
  })

  it('no permite consultar ni confirmar una comida con la identidad de otro perfil', () => {
    expect(() => plannedDraft(menu, second.id, breakfast.id)).toThrow()
    expect(() => reviewMeal(diary, second, ready)).toThrow(/perfil/)
    expect(() => reviewMeal(diary, first, { ...ready, profileId: second.id })).toThrow(/perfil/)
    expect(() => confirmMeal(diary, second, reviewMeal(diary, first, ready), true)).toThrow()
    expect(() => removeMeal(diary, second.id, breakfast.id)).toThrow()
  })

  it('un reintento idéntico conserva la revisión y una confirmación en conflicto exige volver a revisar', () => {
    const firstReview = reviewMeal(diary, first, ready)
    const concurrent = reviewMeal(diary, first, { ...ready, estimatedKcal: 150 })
    const saved = confirmMeal(diary, first, firstReview, true)
    expect(confirmMeal(saved, first, structuredClone(firstReview), true)).toBe(saved)
    expect(() => confirmMeal(saved, first, concurrent, true)).toThrow(/cambió/)
    expect(() => reviewMeal(saved, first, ready, 'add')).toThrow(/corregir/)
    expect(() => reviewMeal(diary, first, ready, 'edit')).toThrow(/corregir/)
    expect(foodDay(saved, menu, today).revision).toBe(1)
  })

  it('distingue un ingrediente desconocido de una restricción y una preferencia de una alergia', () => {
    const unverified = [{ ingredient: 'mezcla', quantity: 1, unit: 'g' as const }]
    expect(reviewMeal(diary, first, { ...ready, ingredients: unverified }).issues).toEqual(['ingredients'])
    const disliked = { kind: 'ingredient', name: 'huevo', from: today, duration: 'permanent' } as const
    expect(reviewMeal(diary, { ...first, exclusions: [disliked] }, ready).issues).toEqual([])
    expect(reviewMeal(diary, { ...first, intolerances: ['huevo'] }, ready).issues).toEqual(['restriction'])
  })
})
