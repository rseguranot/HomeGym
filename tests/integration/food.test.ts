import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, afterEach, vi, describe, it, expect } from 'vitest'
import { transition } from '../../src/domain/actions'
import { nextWeek } from '../../src/domain/next-week'
import { example } from '../domain/example'
import {
  deleteFoodProfile,
  loadFood,
  type FoodSource,
  type FoodState,
} from '../../src/integration/food'
import type { Snapshot } from '../../src/contracts'
import { recipeAmounts } from '../../src/food'
import { membershipKey, endKey } from '../../src/integration/account-scope'

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
})
afterEach(() => vi.unstubAllGlobals())

function snapshot(id = 'ana', date = new Date(2026, 11, 31, 12), diet = 'Variada') {
  const initial: Snapshot = {
    profile: { id, name: id, email: id + '@example.test' },
    revision: 0,
    step: 0,
    answers: {},
  }
  const draft = transition(initial, 0, { type: 'generate', answers: { ...example, diet } }, date)
  const mealId = draft.draft!.days[0].meals[0].id
  const edited = transition(draft, draft.revision, {
    type: 'replace',
    mealId,
    title: 'Casabe con aguacate',
  })
  return transition(edited, edited.revision, { type: 'accept' })
}
function demo(id = 'ana'): FoodSource {
  return { mode: 'demo', snapshot: snapshot(id) }
}
function account(householdId = 'norte'): FoodSource {
  const s = snapshot('m1')
  return {
    mode: 'account',
    view: {
      status: 'active',
      role: 'member',
      email: s.profile.email,
      name: 'Ana',
      snapshot: s,
      family: {
        id: 'f1',
        name: 'familia',
        households: [{ id: householdId, name: 'casa' }],
        members: [{ id: 'm1', name: 'Ana', role: 'member', householdId }],
      },
    },
  }
}
function ready(state: FoodState) {
  if (state.status !== 'ready') throw new Error('Se esperaba un menú revisado.')
  return state
}
async function start(source: FoodSource = demo()) {
  const state = await loadFood(source)
  expect(state.status).toBe('review')
  return ready(await state.change({ type: 'portions', portions: 1 }))
}
const monday = '2026-12-28'
const next = '2027-01-04'
describe('Alimentación desde el plan aceptado', () => {
  it('conserva el plato y la porción elegidos para el próximo lunes al revisar y activar la semana', async () => {
    const source = demo()
    if (source.mode !== 'demo') throw new Error('Se esperaba la demo')
    const state = await start(source)
    const two = ready(await state.change({ type: 'period', period: { start: monday, days: 14 } }))
    const previous = two.day(monday).planned[0]
    const breakfast = two.day(next).planned[0]
    const proposal = nextWeek(source.snapshot)
    const original = proposal.days[0].meals[0]
    const { title } = two.alternatives(breakfast.id).find(recipe => recipe.title !== original.title)!
    const edited = ready(await two.change({ type: 'replace', mealId: breakfast.id, title }))
    const adjusted = ready(await edited.change({ type: 'portion', mealId: breakfast.id, portions: 0.75 }))
    const upcoming = { mode: 'demo' as const, snapshot: { ...source.snapshot, active: proposal, revision: proposal.revision } }
    const preview = await loadFood(upcoming, undefined, true)
    expect(preview.status).toBe('review')
    expect(preview.plan.agenda.days[0].meals[0]).toMatchObject({ id: breakfast.id, title })
    const baseline = two.proposedWeekPurchases(upcoming, []).general
    const forecast = adjusted.proposedWeekPurchases(upcoming, []).general
    const oldAmounts = recipeAmounts(original, 1)
    const newAmounts = recipeAmounts(adjusted.day(next).planned[0], 0.75)
    for (const { ingredient } of [...oldAmounts, ...newAmounts]) {
      const amount = (items: readonly { ingredient: string; quantity: number }[]) =>
        items.find(item => item.ingredient === ingredient)?.quantity ?? 0
      expect(amount(forecast)).toBeCloseTo(amount(baseline) - amount(oldAmounts) + amount(newAmounts))
    }
    expect(ready(await loadFood(source)).day(monday).planned[0]).toEqual(previous)
    const active = ready(await (await loadFood(upcoming)).change({ type: 'portions', portions: 1.5 }))
    expect(active.day(next).planned[0]).toMatchObject({ id: breakfast.id, title, portions: 0.75 })
    expect(active.day(next).planned[1].portions).toBe(1.5)
    expect(active.day(next).entries).toEqual([])
    expect(ready(await loadFood(upcoming)).day(next).planned[0]).toEqual(active.day(next).planned[0])
  })

  it.each([membershipKey('m1'), endKey])(
    'invalida una vista abierta al cambiar %s en otra pestaña',
    async (signal) => {
      const storage = new Map<string, string>()
      vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null })
      const food = await start(account())
      const other = await start()
      const meal = food.day(monday).planned[0]
      const draft = food.draft(meal.id)
      const pending = food.review({ ...draft, ingredientsVerified: true, estimatedKcal: 142 })
      storage.set(membershipKey('m2'), '1')
      expect(food.day(monday).entries).toEqual([])
      storage.set(signal, '2')
      expect(() => food.draft(meal.id)).toThrow(/sesión/)
      expect(() => food.nextWeek()).toThrow(/sesión/)
      await expect(food.confirm(pending, true)).rejects.toThrow(/sesión/)
      await expect(food.change({ type: 'portions', portions: 2 })).rejects.toThrow(/sesión/)
      await expect(food.saveStock({ householdId: 'norte' })).rejects.toThrow(/sesión/)
      expect(other.day(monday).entries).toEqual([])
      expect(ready(await loadFood(account())).diary.entries).toEqual([])
    },
  )
  it('prepara el lunes sin regenerar turnos ya elegidos ni asignar dos veces la misma despensa', async () => {
    const state = await start()
    const two = ready(await state.change({ type: 'period', period: { start: monday, days: 14 } }))
    const breakfast = two.day(next).planned[0]
    const title = two.alternatives(breakfast.id)[0].title
    const edited = ready(await two.change({ type: 'replace', mealId: breakfast.id, title }))
    const portion = ready(
      await edited.change({ type: 'portion', mealId: breakfast.id, portions: 2 }),
    )
    const first = portion.purchases.freshWeeks[0].items.find((item) =>
      portion.purchases.freshWeeks[1].items.some(
        (other) => other.ingredient === item.ingredient && other.quantity >= 1,
      ),
    )!
    const stocked = ready(
      await portion.saveStock({
        householdId: portion.plan.profile.householdId,
        pantry: [{ ingredient: first.ingredient, quantity: first.quantity + 1, unit: first.unit }],
      }),
    )
    const preview = stocked.nextWeek()
    expect(preview.monday).toBe(next)
    expect(preview.days[0].meals[0]).toMatchObject({ id: breakfast.id, title, portions: 2 })
    expect(preview.days.flatMap((day) => day.meals)).toHaveLength(35)
    expect(preview.purchases.freshWeeks).toEqual([stocked.purchases.freshWeeks[1]])
    expect(
      preview.purchases.general.find((item) => item.ingredient === first.ingredient)?.covered,
    ).toBe(1)
    const month = ready(await stocked.change({ type: 'period', period: { month: '2027-01' } }))
    expect(month.nextWeek().days[0].meals).toEqual(month.day(next).planned)
    const week = ready(await month.change({ type: 'period', period: { start: monday, days: 7 } }))
    expect(week.nextWeek().days).toEqual(preview.days)
    const saved = ready(await loadFood(demo()))
    expect(saved.plan.menu.days).toHaveLength(7)
    expect(saved.diary.entries).toEqual([])
    expect(saved.nextWeek()).toEqual(preview)
  })
  it('calcula compras para el plan en revisión con el sobrante y sin guardar la propuesta', async () => {
    const initial = snapshot()
    const propose = (plan: Snapshot): FoodSource => ({ mode: 'demo', snapshot: { ...plan, active: nextWeek(plan) } })
    const current = await start()
    const proposed = propose(initial)
    const baseline = current.proposedWeekPurchases(proposed, []).general
    const item = current.purchases.general.find(row => baseline.some(next => next.ingredient === row.ingredient && next.quantity > 1))!
    const stocked = ready(await current.saveStock({
      householdId: current.plan.profile.householdId,
      pantry: [{ ingredient: item.ingredient, quantity: item.quantity + 1, unit: item.unit }],
    }))
    const estimated = stocked.proposedWeekPurchases(proposed, []).general.find(row => row.ingredient === item.ingredient)
    expect(estimated).toMatchObject({ covered: 1, toBuy: baseline.find(row => row.ingredient === item.ingredient)!.quantity - 1 })
    expect(() => stocked.proposedWeekPurchases(propose(snapshot('juan')), [])).toThrow(/perfil/)
    const saved = ready(await loadFood(demo()))
    expect(saved.plan.agenda.monday).toBe(initial.active!.monday)
    expect(saved.inventory.stock).toEqual(stocked.inventory.stock)
  })

  it('actualiza el menú siguiente al vencer una pausa y mantiene el descarte permanente', async () => {
    const state = await start()
    const paused = ready(
      await state.change({
        type: 'exclude',
        rule: { kind: 'ingredient', name: 'huevo', duration: 'week', from: monday },
      }),
    )
    const nextIngredients = () =>
      paused.nextWeek().days.flatMap((day) => day.meals.flatMap((meal) => meal.ingredients))
    expect(nextIngredients()).toContain('huevo')
    const permanent = ready(
      await paused.change({
        type: 'exclude',
        rule: { kind: 'ingredient', name: 'huevo', duration: 'permanent', from: monday },
      }),
    )
    expect(
      permanent.nextWeek().days.flatMap((day) => day.meals.flatMap((meal) => meal.ingredients)),
    ).not.toContain('huevo')
  })
  it('rechaza una edad de cuenta que contradice la del cuestionario', async () => {
    const source = account()
    if (source.mode === 'account') source.view.age = 16
    await expect(loadFood(source)).rejects.toThrow(/perfil/)
  })
  it('consultar distingue el margen, los registros faltantes y la porción sin registrar consumo', async () => {
    const state = await start()
    const meal = state.day(monday).planned
    const breakfast = { ...state.draft(meal[0].id), ingredientsVerified: true, estimatedKcal: 180 }
    const lunch = { ...state.draft(meal[2].id), ingredientsVerified: true, estimatedKcal: 350 }
    const reference = { referenceKcal: 500 }
    expect(state.consult(breakfast).status).toBe('unrated')
    expect(state.consult({ ...breakfast, portionUncertain: true }, reference).status).toBe(
      'portion',
    )
    expect(state.consult({ ...breakfast, ingredientsVerified: false }, reference).status).toBe(
      'ingredients',
    )
    expect(state.consult({ ...breakfast, estimatedKcal: undefined }, reference).status).toBe(
      'estimate',
    )
    expect(state.consult(lunch, reference).status).toBe('incomplete')
    const answer = state.consult(breakfast, reference)
    expect(answer).toMatchObject({ status: 'within', margin: 320 })
    expect(ready(await loadFood(demo())).diary.entries).toEqual([])
    const once = ready(await state.confirm(answer.review, true))
    expect(once.consult(lunch, reference)).toMatchObject({
      status: 'incomplete',
      missing: [meal[1].slot],
    })
    const current = { ...reference, previousSlotsConfirmed: true }
    expect(once.consult(lunch, current)).toMatchObject({ status: 'above', margin: -30 })
    const edited = ready(
      await once.confirm(once.review({ ...breakfast, estimatedKcal: 150 }, 'edit'), true),
    )
    expect(edited.consult(lunch, current)).toMatchObject({ status: 'within', margin: 0 })
    expect(edited.day(monday).estimatedKcal).toBe(150)
  })
  it('la consulta protege a adolescentes y no autoriza un plato incompatible aunque quepa en el día', async () => {
    const teen = snapshot('menor', undefined, 'Vegana')
    teen.answers.age = 16
    const state = await start({ mode: 'demo', snapshot: teen })
    const draft = {
      ...state.draft(state.day(monday).planned[0].id),
      ingredientsVerified: true,
      estimatedKcal: 200,
    }
    const reference = { referenceKcal: 500 }
    expect(state.consult(draft, reference).status).toBe('unrated')
    const answer = state.consult(
      { ...draft, ingredients: recipeAmounts({ ingredients: ['pollo'] }, 1) },
      reference,
    )
    expect(answer.status).toBe('restricted')
    await expect(state.confirm(answer.review, true)).rejects.toThrow()
  })
  it('pide revisar de nuevo si cambia el menú en otra pestaña y respeta lo ya comido', async () => {
    const state = await start()
    const draft = state.draft(state.day(monday).planned[0].id)
    const checked = state.review({ ...draft, ingredientsVerified: true, estimatedKcal: 195 })
    const second = ready(await loadFood(demo()))
    const changed = ready(
      await second.change({
        type: 'exclude',
        rule: { kind: 'ingredient', name: 'tomate', from: monday, duration: 'week' },
      }),
    )
    await expect(state.confirm(checked, true)).rejects.toThrow(/Cambió el menú/)
    expect(ready(await loadFood(demo())).day(monday).entries).toHaveLength(0)
    expect(changed.day(monday).planned[0].ingredients).not.toContain('tomate')
    // Una preferencia temporal no impide declarar lo consumido de forma manual.
    const actual = changed.review({ ...checked.draft, source: 'text' })
    const saving = changed.confirm(actual, true)
    Object.assign(actual.draft, { estimatedKcal: 7 })
    const saved = ready(await saving)
    expect(saved.day(monday).estimatedKcal).toBe(195)
    expect(saved.day(monday).entries[0].title).toBe('Casabe con aguacate')
  })
  it('ninguna vista previa anterior a la eliminación puede recrear datos', async () => {
    const state = await start()
    const draft = state.draft(state.day(monday).planned[0].id)
    const checked = state.review({ ...draft, ingredientsVerified: true, estimatedKcal: 170 })
    await deleteFoodProfile('ana')
    await expect(state.confirm(checked, true)).rejects.toThrow()
    await expect(state.change({ type: 'portions', portions: 2 })).rejects.toThrow()
    await expect(
      state.saveStock({
        householdId: state.plan.profile.householdId,
        pantry: [{ ingredient: 'casabe', quantity: 10, unit: 'g' }],
      }),
    ).rejects.toThrow()
    const fresh = await start()
    expect(fresh.diary.entries).toEqual([])
    expect(fresh.inventory.stock.pantry).toBeUndefined()
  })
  it('rechaza un cambio de porción o calorías que no se haya mostrado en la revisión', async () => {
    const state = await start()
    const draft = state.draft(state.day(monday).planned[0].id)
    const checked = state.review({ ...draft, ingredientsVerified: true, estimatedKcal: 180 })
    Object.assign(checked.draft, { portions: 2, estimatedKcal: 360 })
    await expect(state.confirm(checked, true)).rejects.toThrow(/revisar/)
    expect(ready(await loadFood(demo())).diary.entries).toEqual([])
    const again = state.review(checked.draft)
    expect(ready(await state.confirm(again, true)).day(monday).estimatedKcal).toBe(360)
  })
  it('un cambio de plato conserva lo que ya se compró, sin contarlo de nuevo', async () => {
    const state = await start()
    const first = state.day(monday).planned[0]
    const item = state.purchases.general.find((x) => x.ingredient === 'casabe')!
    const purchased = [{ ingredient: item.ingredient, unit: item.unit, quantity: item.quantity }]
    const stocked = ready(
      await state.saveStock({ householdId: state.plan.profile.householdId, purchased }),
    )
    const changed = ready(
      await stocked.change({ type: 'replace', mealId: first.id, title: 'Avena con manzana' }),
    )
    expect(changed.inventory.stock.purchased).toEqual(purchased)
    expect(changed.purchases.leftovers).toContainEqual({
      ingredient: 'casabe',
      unit: 'g',
      quantity: 40,
    })
    expect(changed.day(monday).planned[0].title).toBe('Avena con manzana')
  })
  it('conserva porciones, duración, cambios y desayuno al alternar períodos y recargar', async () => {
    const state = await start()
    const breakfast = state.day(monday).planned[0]
    expect(breakfast.title).toBe('Casabe con aguacate')
    const adjusted = ready(
      await state.change({ type: 'portion', mealId: breakfast.id, portions: 0.75 }),
    )
    const extended = ready(
      await adjusted.change({ type: 'period', period: { start: monday, days: 14 } }),
    )
    expect(extended.plan.menu.days).toHaveLength(14)
    expect(extended.day(monday).planned[0]).toMatchObject({
      id: breakfast.id,
      title: breakfast.title,
      portions: 0.75,
    })
    const second = extended.day(next).planned[0]
    const title = extended.alternatives(second.id)[0].title
    const swapped = ready(await extended.change({ type: 'replace', mealId: second.id, title }))
    const month = ready(await swapped.change({ type: 'period', period: { month: '2027-01' } }))
    expect(month.plan.menu.days.flatMap((d) => d.dishes)).toHaveLength(155)
    expect(month.day(next).planned[0].title).toBe(title)
    await month.change({ type: 'period', period: { start: monday, days: 7 } })
    const again = ready(await loadFood(demo()))
    expect(again.day(monday).planned[0].portions).toBe(0.75)
    const final = ready(await again.change({ type: 'period', period: { start: monday, days: 14 } }))
    expect(final.day(next).planned[0].title).toBe(title)
    expect(final.day(monday).entries).toHaveLength(0)
  })
  it('excluye entre miércoles y domingo y conserva preferencias permanentes en la siguiente semana', async () => {
    const initial = await start()
    const extended = ready(
      await initial.change({ type: 'period', period: { start: monday, days: 14 } }),
    )
    const rule = {
      kind: 'ingredient',
      name: 'tomate',
      from: '2026-12-30',
      duration: 'week',
    } as const
    const excluded = ready(await extended.change({ type: 'exclude', rule }))
    expect(excluded.day(monday).planned[0].ingredients).toContain('tomate')
    for (const d of excluded.plan.menu.days.slice(2, 7)) {
      expect(d.dishes.flatMap((dish) => dish.ingredients)).not.toContain('tomate')
    }
    const breakfast = excluded.day(next).planned[0]
    const offers = [breakfast, ...excluded.alternatives(breakfast.id)]
    expect(offers.some((recipe) => recipe.ingredients.includes('tomate'))).toBe(true)
    const permanent = {
      ...rule,
      kind: 'dish',
      name: 'Casabe con aguacate',
      duration: 'permanent',
    } as const
    await excluded.change({ type: 'exclude', rule: permanent })
    const following = await start({
      mode: 'demo',
      snapshot: snapshot('ana', new Date(2027, 0, 6, 12)),
    })
    expect(following.day(next).planned[0].title).not.toBe(permanent.name)
    expect(
      following.alternatives(following.day(next).planned[0].id).map((x) => x.title),
    ).not.toContain(permanent.name)
    const restored = ready(await following.change({ type: 'allow', rule: permanent }))
    expect(restored.day(next).planned[0].title).toBe(permanent.name)
    const other = await start(demo('juan'))
    expect(other.plan.exclusions).toEqual([])
  })
  it('la consulta no guarda y ni los reintentos ni las correcciones duplican el consumo', async () => {
    const state = await start()
    const breakfast = state.day(monday).planned[0]
    const draft = state.draft(breakfast.id)
    const review = state.review({ ...draft, ingredientsVerified: true, estimatedKcal: 270 })
    expect(review.projectedKcal).toBe(270)
    expect(ready(await state.confirm(review, false)).diary.entries).toHaveLength(0)
    await state.confirm(review, true)
    const once = ready(await state.confirm(review, true))
    expect(once.day(monday).pending).toHaveLength(4)
    const correction = once.review({ ...review.draft, estimatedKcal: 210 }, 'edit')
    const twice = ready(await once.confirm(correction, true))
    expect(twice.day(monday)).toMatchObject({ estimatedKcal: 210, entries: [{ id: draft.id }] })
    expect(twice.day(monday).planned[0]).toEqual(breakfast)
    expect((await start(demo('juan'))).diary.entries).toEqual([])
    await twice.remove(draft.id)
    expect(ready(await loadFood(demo())).day(monday).pending).toHaveLength(5)
    await expect(once.confirm(correction, true)).rejects.toThrow()
  })
  it('impide platos no compatibles, porciones sin revisar y cambios fuera del calendario', async () => {
    const source = { mode: 'demo', snapshot: snapshot('veg', undefined, 'Vegana') } as const
    const first = await loadFood(source)
    await expect(first.change({ type: 'portions', portions: 0 })).rejects.toThrow()
    const state = await start(source)
    const lunch = state.day(monday).planned[2]
    await expect(
      state.change({ type: 'replace', mealId: lunch.id, title: 'Pollo con arroz' }),
    ).rejects.toThrow()
    const review = state.review({
      ...state.draft(lunch.id),
      source: 'photo',
      portionUncertain: true,
      ingredients: recipeAmounts({ ingredients: ['pollo'] }, 1),
      ingredientsVerified: true,
      estimatedKcal: 200,
    })
    expect(review.issues).toEqual(expect.arrayContaining(['restriction', 'portion']))
    await expect(state.confirm(review, true)).rejects.toThrow()
    await expect(state.change({ type: 'period', period: { month: '2027-02' } })).rejects.toThrow()
    expect(ready(await loadFood(source)).diary.entries).toEqual([])
  })
  it('mantiene la despensa del hogar original y el diario personal cuando el miembro se muda', async () => {
    const source = account()
    const first = await start(source)
    const line = first.purchases.general[0]
    const pantry = [{ ingredient: line.ingredient, unit: line.unit, quantity: line.quantity / 2 }]
    const updated = ready(await first.saveStock({ householdId: 'norte', pantry }))
    expect(updated.purchases.general[0].toBuy).toBeCloseTo(line.quantity / 2)
    const draft = updated.draft(updated.day(monday).planned[0].id)
    await updated.confirm(
      updated.review({ ...draft, ingredientsVerified: true, estimatedKcal: 125 }),
      true,
    )
    const moved = await start(account('sur'))
    expect(moved.inventory.stock.pantry).toBeUndefined()
    expect(moved.day(monday).estimatedKcal).toBe(125)
    await expect(moved.saveStock({ householdId: 'norte', pantry })).rejects.toThrow()
    expect(ready(await loadFood(source)).inventory.stock.pantry).toEqual(pantry)
    await deleteFoodProfile('m1')
    const empty = await start(source)
    expect(empty.inventory.stock.pantry).toBeUndefined()
    expect(empty.diary.entries).toEqual([])
    expect((await start(account('sur'))).diary.entries).toEqual([])
  })
  it('rechaza cambios concurrentes con revisión antigua y perfiles inconsistentes', async () => {
    const state = await start()
    const outcomes = await Promise.allSettled(
      [1.5, 2].map((portions) => state.change({ type: 'portions', portions })),
    )
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
    const foreign = account()
    if (foreign.mode === 'account') foreign.view.email = 'other@example.test'
    await expect(loadFood(foreign)).rejects.toThrow()
  })
})
