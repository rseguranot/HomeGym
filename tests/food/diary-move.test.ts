import { describe, expect, it } from 'vitest'
import {
  confirmMeal, emptyDiary, foodDay, plannedDraft, planMenu, profileMenu, removeMeal, reviewMeal,
  type FoodDiary, type MealDraft,
} from '../../src/food'
import { first, second, together, week } from './fixtures'

const menu = planMenu({ period: week, profiles: [first, second], shared: [together] })
const [monday, tuesday] = profileMenu(menu, first.id)
const breakfast = monday.meals[0]
const empty = emptyDiary(first.id)
const original = plannedDraft(menu, first.id, breakfast.id)
const replacement = (diary: FoodDiary) => plannedDraft(menu, first.id, breakfast.id, diary)
const checked = (draft: MealDraft, estimatedKcal: number) => ({ ...draft, ingredientsVerified: true, estimatedKcal })
const initialReview = reviewMeal(empty, first, checked(original, 100))
const saved = confirmMeal(empty, first, initialReview, true)

function move(diary: FoodDiary, id: string, date: string, slot: string) {
  const entry = diary.entries.find(item => item.id === id)!
  const review = reviewMeal(diary, first, { ...entry, date, slot }, 'edit')
  const result = confirmMeal(diary, first, review, true)
  expect(confirmMeal(result, first, structuredClone(review), true)).toBe(result)
  return result
}

describe('Registro de una comida en el turno que quedó libre', () => {
  it('conserva el ID de menú al empezar y si el registro sigue en su fecha y turno', () => {
    expect(replacement(empty)).toEqual(original)
    expect(replacement(saved)).toEqual(original)
    expect(() => reviewMeal(saved, first, checked(replacement(saved), 100))).toThrow(/corregir/)
    expect(confirmMeal(saved, first, initialReview, true)).toBe(saved)
  })

  it.each([
    { date: tuesday.date, slot: breakfast.slot },
    { date: monday.date, slot: 'Cena' },
    { date: tuesday.date, slot: 'Almuerzo' },
  ])('libera el desayuno al trasladarlo a $date, $slot y mantiene ambos registros', ({ date, slot }) => {
    const moved = move(saved, breakfast.id, date, slot)
    const previous = moved.entries[0]
    expect(previous).toMatchObject({ id: breakfast.id, date, slot, estimatedKcal: 100 })
    expect(foodDay(moved, menu, monday.date).pending).toContainEqual(breakfast)
    const fresh = replacement(moved)
    expect(fresh.id).not.toBe(breakfast.id)
    expect(fresh).toEqual({ ...original, id: fresh.id })
    expect(replacement(structuredClone(moved))).toEqual(fresh)
    const review = reviewMeal(moved, first, checked(fresh, 80))
    expect(review.projectedKcal).toBe(date === monday.date ? 180 : 80)
    expect(confirmMeal(moved, first, review, false)).toBe(moved)
    const result = confirmMeal(moved, first, review, true)
    expect(result.entries).toEqual([previous, checked(fresh, 80)])
    expect(result.revision).toBe(moved.revision + 1)
    expect(confirmMeal(result, first, structuredClone(review), true)).toBe(result)
    expect(() => confirmMeal(result, first, initialReview, true)).toThrow(/cambió/)
    expect(replacement(result).id).toBe(fresh.id)
    expect(() => reviewMeal(result, first, checked(replacement(result), 80))).toThrow(/corregir/)
    const day = foodDay(result, menu, monday.date)
    expect(day.pending).not.toContainEqual(breakfast)
    expect(day.estimatedKcal).toBe(date === monday.date ? 180 : 80)
    expect(foodDay(result, menu, tuesday.date).estimatedKcal).toBe(date === monday.date ? 0 : 100)
    expect(plannedDraft(menu, first.id, breakfast.id)).toEqual(original)
  })

  it('tras mover dos veces conserva las claves aunque se borren primero los registros trasladados', () => {
    const moved = move(saved, breakfast.id, tuesday.date, breakfast.slot)
    const firstExtra = checked(replacement(moved), 90)
    const review = reviewMeal(moved, first, firstExtra)
    const added = confirmMeal(moved, first, review, true)
    const movedAgain = move(added, firstExtra.id, monday.date, 'Cena')
    expect(() => confirmMeal(movedAgain, first, review, true)).toThrow(/cambió/)
    const secondExtra = checked(replacement(movedAgain), 75)
    expect(new Set([breakfast.id, firstExtra.id, secondExtra.id]).size).toBe(3)
    const latest = reviewMeal(movedAgain, first, secondExtra)
    const all = confirmMeal(movedAgain, first, latest, true)
    expect(all.entries.map(entry => entry.id)).toEqual([breakfast.id, firstExtra.id, secondExtra.id])
    expect(foodDay(all, menu, monday.date).estimatedKcal).toBe(165)
    const withoutFirst = removeMeal(all, first.id, firstExtra.id)
    expect(replacement(withoutFirst).id).toBe(secondExtra.id)
    const remaining = removeMeal(withoutFirst, first.id, breakfast.id)
    expect(replacement(remaining).id).toBe(secondExtra.id)
    expect(confirmMeal(remaining, first, latest, true)).toBe(remaining)
    const cleared = removeMeal(remaining, first.id, secondExtra.id)
    expect(replacement(cleared)).toEqual(original)
    expect(() => confirmMeal(cleared, first, latest, true)).toThrow(/cambió/)
  })

  it('dos revisiones paralelas reciben la misma clave y solo acepta el reintento de la que se guardó', () => {
    const moved = move(saved, breakfast.id, monday.date, 'Almuerzo')
    const a = reviewMeal(moved, first, checked(replacement(moved), 75))
    const b = reviewMeal(moved, first, checked(replacement(structuredClone(moved)), 80))
    expect(a.draft.id).toBe(b.draft.id)
    const once = confirmMeal(moved, first, a, true)
    expect(() => confirmMeal(once, first, b, true)).toThrow(/cambió/)
    const correction = reviewMeal(once, first, checked(a.draft, 65), 'edit')
    const edited = confirmMeal(once, first, correction, true)
    expect(confirmMeal(edited, first, correction, true)).toBe(edited)
    expect(() => confirmMeal(edited, first, a, true)).toThrow(/cambió/)
    expect(edited.entries[0]).toEqual(moved.entries[0])
    expect(edited.entries[1]).toMatchObject({ id: a.draft.id, estimatedKcal: 65 })
    expect(foodDay(edited, menu, monday.date).estimatedKcal).toBe(165)
  })

  it('evita colisiones con claves manuales y con otros turnos importados aún sin registrar', () => {
    const moved = move(saved, breakfast.id, tuesday.date, 'Cena')
    const manual = { ...checked(replacement(moved), 50), source: 'text' as const, slot: 'Almuerzo' }
    const both = confirmMeal(moved, first, reviewMeal(moved, first, manual), true)
    const reserved = replacement(both).id
    expect(reserved).not.toBe(manual.id)
    const imported = structuredClone(menu)
    const serving = imported.days[0].dishes[1].servings.find(item => item.profileId === first.id)!
    Object.assign(serving, { mealId: reserved })
    const draft = plannedDraft(imported, first.id, breakfast.id, both)
    expect([breakfast.id, manual.id, reserved]).not.toContain(draft.id)
    const result = confirmMeal(both, first, reviewMeal(both, first, checked(draft, 75)), true)
    expect(plannedDraft(imported, first.id, reserved, result).id).toBe(reserved)
    expect(plannedDraft(imported, first.id, breakfast.id, result).id).toBe(draft.id)
    expect(result.entries[1]).toEqual(manual)
  })

  it('un diario ajeno o mezclado no decide las claves de otro perfil aunque compartan el plato', () => {
    expect(() => replacement(emptyDiary(second.id))).toThrow(/perfil/)
    const mixed = { ...saved, entries: [{ ...saved.entries[0], profileId: second.id }] }
    expect(() => replacement(mixed)).toThrow(/perfil/)
    const other = profileMenu(menu, second.id)[0].meals[0]
    expect(() => plannedDraft(menu, first.id, other.id, saved)).toThrow(/perfil/)
    expect(plannedDraft(menu, second.id, other.id, emptyDiary(second.id)).id).toBe(other.id)
  })
})
