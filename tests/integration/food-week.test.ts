import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../../src/contracts'
import { transition } from '../../src/domain/actions'
import { confirmMeal, reviewMeal, type MealDraft } from '../../src/food'
import { loadFood, type FoodState, type ReadyFood } from '../../src/integration/food'
import { foodComment, weeklyFood } from '../../src/integration/food-week'
import { example } from '../domain/example'

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()) })
afterEach(() => vi.unstubAllGlobals())

const monday = '2026-12-28'
const wednesday = '2026-12-30'
const sunday = '2027-01-03'
const next = '2027-01-04'

function ready(state: FoodState): ReadyFood {
  if (state.status !== 'ready') throw new Error('Falta confirmar las porciones.')
  return state
}

async function start(age = 25, id = 'persona-privada') {
  const initial: Snapshot = {
    profile: { id, name: 'Ana', email: id + '@example.test' }, revision: 0, step: 0, answers: {},
  }
  const draft = transition(initial, 0, { type: 'generate', answers: { ...example, age } }, new Date(2026, 11, 30, 12))
  const snapshot = transition(draft, draft.revision, { type: 'accept' })
  const state = await loadFood({ mode: 'demo', snapshot })
  return ready(await state.change({ type: 'portions', portions: 1 }))
}

function meal(food: ReadyFood, date: string, slot: number, estimatedKcal: number): MealDraft {
  const actual = food.draft(food.day(date).planned[slot].id)
  return { ...actual, ingredientsVerified: true, estimatedKcal }
}

async function add(food: ReadyFood, draft: MealDraft) {
  return ready(await food.confirm(food.review(draft), true))
}

describe('Resumen privado de alimentación', () => {
  it('limita el comentario a registros transcurridos del perfil, hogar y semana vigentes', async () => {
    const food = await start(16)
    const plan = food.plan.agenda
    const dish = meal(food, wednesday, 0, 321)
    const saved = await add(food, { ...dish, title: 'Mi plato privado' })
    expect(foodComment(plan, saved, monday)).toBe('')
    expect(foodComment({ ...plan, monday: next }, saved, sunday)).toBe('')
    expect(foodComment({ ...plan, profileId: 'otro' }, saved, sunday)).toBe('')
    expect(foodComment(plan, { ...saved, inventory: { stock: { householdId: 'otro' } } }, sunday)).toBe('')
    const line = foodComment(plan, saved, wednesday)
    expect(line).toContain('un plato distinto')
    expect(line).not.toMatch(/321|privado|calor/i)
    const changed = ready(await saved.confirm(saved.review(dish, 'edit'), true))
    expect(foodComment(plan, changed, wednesday)).toContain('una comida el miércoles')
    expect(foodComment(plan, changed, wednesday)).not.toContain('un plato distinto')
    expect(foodComment(plan, ready(await changed.remove(dish.id)), sunday)).toBe('')
  })

  it('separa la semana futura, el diario vacío, la consulta y una estimación confirmada de cero', async () => {
    const food = await start()
    const requested = food.review(meal(food, monday, 0, 0))
    const cancelled = ready(await food.confirm(requested, false))
    expect(weeklyFood(cancelled, monday, monday)).toMatchObject({
      through: monday, elapsedDays: 1, recordedDays: 0, recordedMeals: 0, recordedSlots: 0,
      estimatedKcal: null, comparedSlots: 0, differentSlots: 0, feedback: expect.stringMatching(/no hay comidas/),
    })
    const saved = ready(await food.confirm(requested, true))
    expect(weeklyFood(saved, '2026-12-27', monday)).toMatchObject({
      elapsedDays: 0, through: null, recordedMeals: 0, estimatedKcal: null, feedback: expect.stringMatching(/no ha empezado/),
    })
    expect(weeklyFood(saved, monday)).toMatchObject({ estimatedKcal: 0, recordedMeals: 1, recordedDays: 1 })
  })

  it('limita el comentario a los dos días registrados y omite los datos privados y las fechas posteriores', async () => {
    let food = await start()
    const original = meal(food, monday, 0, 100)
    const changed = {
      ...meal(food, wednesday, 4, 125), title: 'Nombre privado del plato', source: 'text' as const, id: 'entrada-privada',
    }
    food = await add(food, changed)
    food = await add(food, original)
    const result = weeklyFood(food, wednesday, monday)
    expect(result).toMatchObject({
      monday, sunday, through: wednesday, elapsedDays: 3, recordedDays: 2, recordedMeals: 2,
      recordedSlots: 2, comparedSlots: 2, differentSlots: 1, estimatedKcal: 225,
    })
    expect(result.feedback).toContain('el lunes y el miércoles')
    expect(result.feedback).toContain('la cena del miércoles')
    expect(result.feedback).toContain('plato distinto')
    expect(result.feedback).not.toMatch(/martes|jueves|viernes|sábado|domingo|omitiste|faltaste|compensar|deberías/i)
    expect(JSON.stringify(result)).not.toMatch(/privad|example\.test|ingredients|profileId|householdId|entries|diary|source/i)
    expect(JSON.stringify(result)).not.toContain(original.title)
    const future = await add(food, meal(food, sunday, 2, 500))
    expect(weeklyFood(future, wednesday, monday)).toEqual(result)
    expect(weeklyFood(future, sunday, monday)).toMatchObject({ recordedDays: 3, recordedMeals: 3, estimatedKcal: 725 })
    expect(weeklyFood(future, next, monday)).toEqual(weeklyFood(future, sunday, monday))
  })

  it('recalcula al corregir y borrar el domingo, incluso si se repite una confirmación', async () => {
    const food = await start()
    const draft = meal(food, sunday, 1, 150)
    const review = food.review(draft)
    const first = ready(await food.confirm(review, true))
    const twice = ready(await food.confirm(review, true))
    const before = weeklyFood(first, sunday)
    expect(weeklyFood(twice, sunday)).toEqual(before)
    expect(before).toMatchObject({ differentSlots: 0, recordedMeals: 1, estimatedKcal: 150 })
    const edit = twice.review({ ...draft, portions: 0.5, estimatedKcal: 75 }, 'edit')
    const corrected = ready(await twice.confirm(edit, true))
    const after = weeklyFood(corrected, sunday)
    expect(after).toMatchObject({ differentSlots: 1, recordedMeals: 1, estimatedKcal: 75 })
    expect(after.feedback).toContain('la merienda de la mañana del domingo')
    expect(after.feedback).toContain('porción distinta')
    const removed = ready(await corrected.remove(draft.id))
    expect(weeklyFood(removed, sunday)).toEqual(weeklyFood(food, sunday))
    expect(weeklyFood(first, sunday)).toEqual(before)
  })

  it('suma dos ingestas distintas en un turno sin afirmar cuál reemplazó al plato del menú', async () => {
    const food = await start()
    const breakfast = meal(food, monday, 0, 0.1)
    const first = await add(food, breakfast)
    const both = await add(first, {
      ...breakfast, id: 'adicional', title: 'Otra elección', source: 'voice', estimatedKcal: 0.2,
    })
    const result = weeklyFood(both, sunday)
    expect(result).toMatchObject({
      recordedMeals: 2, recordedSlots: 1, recordedDays: 1, estimatedKcal: 0.3, comparedSlots: 0, differentSlots: 0,
    })
    expect(result.feedback).not.toMatch(/distint|reemplaz|hábito/i)
  })

  it('admite una segunda semana y compara solo los días con menú visible al cambiar de mes', async () => {
    let food = await start()
    food = ready(await food.change({ type: 'period', period: { start: monday, days: 14 } }))
    food = await add(food, { ...meal(food, monday, 0, 100), portions: 2 })
    food = await add(food, meal(food, sunday, 1, 125))
    food = await add(food, meal(food, next, 2, 225))
    expect(weeklyFood(food, next, monday)).toMatchObject({ recordedMeals: 2, estimatedKcal: 225, differentSlots: 1 })
    expect(weeklyFood(food, next, next)).toMatchObject({ recordedMeals: 1, through: next, elapsedDays: 1 })
    const january = ready(await food.change({ type: 'period', period: { month: '2027-01' } }))
    expect(weeklyFood(january, next, monday)).toMatchObject({
      recordedMeals: 2, recordedDays: 2, estimatedKcal: 225, comparedSlots: 1, differentSlots: 0,
    })
  })

  it('compara con el menú actual sin alterar el consumo ni presentar el cambio como un incumplimiento', async () => {
    const food = await start()
    const breakfast = meal(food, monday, 0, 115)
    const saved = await add(food, breakfast)
    const title = saved.alternatives(breakfast.id)[0].title
    const changed = ready(await saved.change({ type: 'replace', mealId: breakfast.id, title }))
    const summary = weeklyFood(changed, sunday)
    expect(summary).toMatchObject({ differentSlots: 1, recordedMeals: 1, estimatedKcal: 115 })
    expect(summary.feedback).toContain('menú actual')
    expect(summary.feedback).not.toMatch(/incumpli|culpa|fallaste|desvío|debes/i)
    expect(changed.diary).toEqual(saved.diary)
    expect(weeklyFood(saved, sunday).differentSlots).toBe(0)
  })

  it.each([15, 17])('a los %i años reconoce la constancia sin metas ni recomendaciones de compensación', async age => {
    const food = await start(age)
    let diary = food.diary
    const { profile, menu } = food.plan
    for (const day of menu.days) {
      for (const [index] of day.dishes.entries()) {
        const review = reviewMeal(diary, profile, meal(food, day.date, index, 10))
        diary = confirmMeal(diary, profile, review, true)
      }
    }
    const result = weeklyFood({ ...food, diary }, sunday)
    expect(result).toMatchObject({ recordedDays: 7, recordedSlots: 35, estimatedKcal: 350 })
    expect(result.feedback).toContain('cinco turnos de cada día')
    expect(result.feedback).not.toMatch(/peso|calor|déficit|meta|adelgaz|objetivo|compensa|ejercicio|entren|culpa|exceso/i)
    expect(result).not.toHaveProperty('remainingKcal')
    expect(result).not.toHaveProperty('targetKcal')
  })
})

describe('Ámbito del cierre de alimentación', () => {
  it('rechaza fechas imposibles, semanas que no empiezan en lunes y períodos ajenos al menú', async () => {
    const food = await start()
    for (const invalid of ['2026-12-32', '2027-02-29', '2026-12-29T00:00:00Z', '']) {
      expect(() => weeklyFood(food, invalid, monday)).toThrow(/fecha/i)
      expect(() => weeklyFood(food, sunday, invalid)).toThrow(/fecha/i)
    }
    expect(() => weeklyFood(food, sunday, wednesday)).toThrow(/lunes/)
    expect(() => weeklyFood(food, next, next)).toThrow(/semana/)
    const extended = { ...food.plan, period: { start: monday, days: 14 } as const }
    expect(() => weeklyFood({ ...food, plan: extended }, sunday)).toThrow(/período/)
  })

  it('bloquea perfiles, hogares, porciones o diarios cruzados sin incluir contenido ajeno', async () => {
    const food = await start()
    const other = await start(25, 'perfil-ajeno')
    const foreign = await add(other, meal(other, monday, 0, 140))
    const { plan, diary } = food
    const mixed = { ...diary, entries: foreign.diary.entries }
    const invalid: ReadyFood[] = [
      { ...food, diary: foreign.diary },
      { ...food, diary: mixed },
      { ...food, inventory: foreign.inventory },
      { ...food, plan: { ...plan, profile: foreign.plan.profile } },
      { ...food, plan: { ...plan, agenda: foreign.plan.agenda } },
      { ...food, plan: { ...plan, menu: { ...plan.menu, householdId: 'otro-hogar' } } },
      { ...food, plan: { ...plan, menu: { ...plan.menu, profileIds: [foreign.diary.profileId] } } },
      { ...food, plan: { ...plan, menu: { ...plan.menu, days: foreign.plan.menu.days } } },
    ]
    for (const state of invalid) {
      expect(() => weeklyFood(state, sunday, monday)).toThrow(/perfil|hogar/)
    }
  })

  it('rechaza registros duplicados, no confirmados o con una estimación inválida', async () => {
    const food = await start()
    const saved = await add(food, meal(food, monday, 0, 100))
    const entry = saved.diary.entries[0]
    for (const entries of [
      [entry, entry], [{ ...entry, ingredientsVerified: false }], [{ ...entry, portionUncertain: true }],
      [{ ...entry, estimatedKcal: -1 }], [{ ...entry, estimatedKcal: NaN }],
      [{ ...entry, estimatedKcal: Number.MAX_VALUE }, { ...entry, id: 'otra', estimatedKcal: Number.MAX_VALUE }],
    ]) {
      const diary = { ...saved.diary, entries }
      expect(() => weeklyFood({ ...saved, diary }, sunday)).toThrow(/comidas|rango/)
    }
  })

  it('el resultado depende de las fechas y datos recibidos, sin consultar el reloj ni modificar el diario', async () => {
    const food = await start()
    const first = await add(food, { ...meal(food, wednesday, 2, 140), portions: 0.5 })
    const state = await add(first, { ...meal(food, monday, 0, 55), portions: 2 })
    const original = structuredClone(state.diary)
    const otherOrder = { ...state.diary, entries: [...state.diary.entries].reverse() }
    const result = weeklyFood(state, sunday)
    expect(result.feedback).toContain('desayuno del lunes')
    expect(result.differentSlots).toBe(2)
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2030-12-01T20:00:00Z'))
      expect(weeklyFood({ ...state, diary: otherOrder }, sunday)).toEqual(result)
      expect(weeklyFood(state, sunday)).toEqual(result)
    } finally {
      vi.useRealTimers()
    }
    expect(state.diary).toEqual(original)
  })
})
