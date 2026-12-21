// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Answers } from '../../src/contracts'
import type { AccountResult, AccountView } from '../../src/contracts/accounts'
import { generatePlan } from '../../src/domain/plan'
import { exclusionOptions, exclusionsOn, type Exclusion } from '../../src/food/catalog'
import { sundayOf } from '../../src/food/calendar'
import { loadFood, type FoodSource, type FoodState, type ReadyFood } from '../../src/integration/food'
import type { AccountTransport } from '../../src/integration/sync'
import { FoodScreen, useMeals } from '../../src/ui/FoodScreen'
import { HouseholdKitchen } from '../../src/ui/HouseholdKitchen'
import { example } from '../domain/example'
import { first } from './fixtures'

const dialog = HTMLDialogElement.prototype
const needsDialog = !dialog.showModal
beforeAll(() => {
  if (needsDialog) {
    dialog.showModal = function () { this.open = true }
    dialog.close = function () { this.open = false }
  }
})
afterAll(() => {
  if (needsDialog) {
    Reflect.deleteProperty(dialog, 'showModal')
    Reflect.deleteProperty(dialog, 'close')
  }
})
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const monday = '2026-12-28'
const wednesday = '2026-12-30'
const sunday = '2027-01-03'
const next = '2027-01-04'
const pause: Exclusion = { kind: 'ingredient', name: 'huevo', from: wednesday, duration: 'week' }
const permanent: Exclusion = { kind: 'dish', name: 'Casabe con aguacate', from: monday, duration: 'permanent' }

function source(answers: Answers = example, date = monday): Extract<FoodSource, { mode: 'demo' }> {
  const profile = { id: 'demo', name: 'Perfil ficticio', email: 'demo@example.test' }
  const active = generatePlan(profile.id, answers, 1, new Date(date + 'T12:00:00'))
  return { mode: 'demo', snapshot: { profile, active, answers, revision: 2, step: 0 } }
}

function kitchenAccount(): AccountView & { snapshot: NonNullable<AccountView['snapshot']> } {
  const { snapshot } = source()
  const { name, email, id } = snapshot.profile
  return {
    status: 'active', role: 'member', name, email, snapshot,
    family: {
      id: 'ceibas', name: 'Ceibas', households: [{ id: 'casa', name: 'Casa' }],
      members: [{ id, name, householdId: 'casa', role: 'member' }],
    },
  }
}

function ready(food: FoodState): ReadyFood {
  if (food.status !== 'ready') throw new Error('Faltan las porciones.')
  return food
}

async function start(input: FoodSource) {
  const initial = await loadFood(input)
  const week = await initial.change({ type: 'portions', portions: 1 })
  return ready(await week.change({ type: 'period', period: { start: monday, days: 14 } }))
}

function show(initial: FoodState, date: string) {
  function Demo() {
    const [food, saved] = useState(initial)
    return <FoodScreen food={food} date={date} saved={saved} error={undefined}
      refresh={vi.fn()} select={vi.fn()} />
  }
  const view = render(<Demo />)
  if (initial.status === 'ready') fireEvent.click(screen.getByText('Porciones y preferencias'))
  return view
}

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }))
const choose = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } })
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

it('conserva el borrador de comida al reconectar y exige revisar de nuevo antes de guardar', async () => {
  const online = await start(source())
  const confirm = vi.spyOn(online, 'confirm')
  const offline = { ...online, offline: true, confirm: vi.fn<ReadyFood['confirm']>().mockRejectedValue(new Error('Sin red')) }
  const saved = vi.fn()
  const props = { date: monday, saved, error: undefined, refresh: vi.fn(), select: vi.fn(), account: kitchenAccount() }
  const view = render(<FoodScreen {...props} food={offline} />)
  click('Agregar comida')
  choose('Plato', 'Desayuno al volver')
  fireEvent.change(screen.getByLabelText(/Kcal estimadas/), { target: { value: '250' } })
  fireEvent.click(screen.getByLabelText(/Revisé la porción/))
  click('Revisar comida')
  expect(screen.getByRole('button', { name: 'Confirmar comida' })).toBeDisabled()

  view.rerender(<FoodScreen {...props} food={online} />)
  expect(screen.getByRole('heading', { name: 'Desayuno al volver' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Confirmar comida' })).toBeDisabled()
  click('Volver a editar')
  expect(screen.getByLabelText('Plato')).toHaveValue('Desayuno al volver')
  expect(screen.getByLabelText(/Kcal estimadas/)).toHaveValue('250')

  click('Revisar comida')
  click('Confirmar comida')
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1))
  expect(offline.confirm).not.toHaveBeenCalled()
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(saved.mock.calls[0][0].diary.entries).toMatchObject([{ title: 'Desayuno al volver', estimatedKcal: 250 }])
})

it('no cambia la revisión del diario de una comida abierta sin conexión', async () => {
  const original = await start(source())
  const draft = original.draft(original.plan.agenda.days[0].meals[0].id)
  const fresh = ready(await original.confirm(original.review({ ...draft, estimatedKcal: 250, ingredientsVerified: true }), true))
  const blocked = vi.fn<ReadyFood['confirm']>().mockRejectedValue(new Error('Sin red'))
  const props = { date: monday, saved: vi.fn(), error: undefined, refresh: vi.fn(), select: vi.fn(), account: kitchenAccount() }
  const view = render(<FoodScreen {...props} food={{ ...original, offline: true, confirm: blocked }} />)
  click('Agregar comida')
  choose('Plato', 'Desayuno aún sin guardar')
  view.rerender(<FoodScreen {...props} food={fresh} />)
  const editor = screen.getByRole('dialog', { name: 'Agregar comida' })
  expect(within(editor).getByLabelText('Plato')).toHaveValue('Desayuno aún sin guardar')
  expect(within(editor).getByRole('status')).toHaveTextContent('El menú o el diario cambió')
  expect(blocked).not.toHaveBeenCalled()
  expect(props.saved).not.toHaveBeenCalled()
})

it.each([true, false])('espera el guardado inicial antes de aceptar otra acción del menú (%s)', async succeeds => {
  const pending = await loadFood(source())
  let resolve!: (food: ReadyFood) => void
  let reject!: (error: Error) => void
  const receipt = new Promise<ReadyFood>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  const change = vi.fn(() => receipt)
  show({ ...pending, change }, monday)
  const meals = within(screen.getByRole('list', { name: 'Comidas del día' }))
  const snack = meals.getByRole('button', { name: /^Merienda de la mañana ·/ })
  expect(snack).toBeEnabled()

  click('Confirmar porciones')
  expect(change).toHaveBeenCalledExactlyOnceWith({ type: 'portions', portions: 1 })
  expect(screen.getByRole('button', { name: 'Guardando porciones…' })).toBeDisabled()
  for (const button of [snack, ...screen.getAllByRole('button', { name: /^(Próxima comida ·|Agregar comida$|Compras$)/ })]) {
    expect(button).toBeDisabled()
    fireEvent.click(button)
  }
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  if (succeeds) resolve(ready(await pending.change({ type: 'portions', portions: 1 })))
  else reject(new Error('Fallo ficticio de almacenamiento'))
  await waitFor(() => expect(snack).toBeEnabled())
  fireEvent.click(snack)
  const active = await screen.findByRole('dialog')
  if (succeeds) expect(within(active).getByRole('heading', { name: /^Ingredientes ·/ })).toBeVisible()
  else expect(active).toHaveAccessibleName('Confirma tus porciones')
})

describe('Transporte inyectado en Alimentación', () => {
  it('usa el transporte de la cuenta incluso en vista previa', async () => {
    const account = kitchenAccount()
    const remote = vi.fn<AccountTransport>().mockRejectedValue(new Error('Consulta ficticia rechazada.'))
    const { result } = renderHook(() => useMeals(account.snapshot, account, true, remote))
    await waitFor(() => expect(result.current.error).toBe('Consulta ficticia rechazada.'))
    expect(remote.mock.calls).toEqual(expect.arrayContaining([
      [{ type: 'readFood' }], [{ type: 'readDiary' }],
    ]))
  })

  it('carga la demo local aunque se le entregue un transporte', async () => {
    const account = kitchenAccount()
    const remote = vi.fn<AccountTransport>()
    const { result } = renderHook(() => useMeals(account.snapshot, undefined, false, remote))
    await waitFor(() => expect(result.current.food).toBeDefined())
    expect(remote).not.toHaveBeenCalled()
  })

  it('vuelve a consultar al retomar el mismo hogar y no pide datos si el ámbito deja de ser válido', async () => {
    const account = kitchenAccount()
    const remote = vi.fn<AccountTransport>().mockRejectedValue(new Error('Consulta ficticia rechazada.'))
    const { result, rerender } = renderHook((view: typeof account) => useMeals(view.snapshot, view, false, remote),
      { initialProps: account })
    await waitFor(() => expect(result.current.error).toBe('Consulta ficticia rechazada.'))
    rerender({ ...account, snapshot: { ...account.snapshot } })
    expect(remote).toHaveBeenCalledTimes(2)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(remote).toHaveBeenCalledTimes(4))
    rerender({ ...account, family: { ...account.family!, households: [] } })
    await waitFor(() => expect(result.current.error).toBe('Vuelve a entrar con el perfil activo de tu familia.'))
    expect(result.current.food).toBeUndefined()
    expect(remote).toHaveBeenCalledTimes(4)
  })

  it('recupera el menú si vuelve la conexión antes de que termine la consulta sin red', async () => {
    const account = kitchenAccount()
    const { profile, active } = account.snapshot
    let fail!: (error: Error) => void
    const slow = new Promise<AccountResult>((_, reject) => { fail = reject })
    const remote = vi.fn<AccountTransport>(async command => command.type === 'readFood'
      ? { view: account, food: {
        profileId: profile.id, householdId: 'casa', monday, planRevision: active!.revision,
        revision: 1, settings: { period: { start: monday, days: 7 }, portions: 1, changes: {} },
        exclusions: [], stock: { householdId: 'casa' },
      } }
      : { view: account, diary: { profileId: profile.id, revision: 0, entries: [] } })
    remote.mockImplementationOnce(() => slow).mockImplementationOnce(() => slow)
    const { result } = renderHook(() => useMeals(account.snapshot, account, false, remote))
    await waitFor(() => expect(remote).toHaveBeenCalledTimes(2))
    act(() => {
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('online'))
    })
    expect(remote).toHaveBeenCalledTimes(2)
    await act(async () => { fail(new TypeError('La consulta anterior no tenía red')) })
    await waitFor(() => expect(result.current.food).toMatchObject({ status: 'ready', offline: false }))
    expect(remote).toHaveBeenCalledTimes(4)
    expect(result.current.error).toBeUndefined()
  })

  it('usa el transporte de Cocina compartida y cancela la consulta al salir', async () => {
    const account = kitchenAccount()
    const food = await start({ mode: 'account', view: account })
    const remote = vi.fn<AccountTransport>().mockImplementation(() => new Promise(() => {}))
    const view = render(<HouseholdKitchen food={food} account={account} remote={remote} close={vi.fn()} />)
    await waitFor(() => expect(remote).toHaveBeenCalledOnce())
    const [command, signal] = remote.mock.calls[0]
    expect(command).toEqual({ type: 'kitchen' })
    expect(signal?.aborted).toBe(false)
    view.unmount()
    expect(signal?.aborted).toBe(true)
  })
})

describe('Preferencias de comidas de la demo', () => {
  it('muestra los pasos de la chía con mango de un plan anterior junto a sus ingredientes', async () => {
    const saved = source()
    const [day] = saved.snapshot.active!.days
    Object.assign(day.meals[0], { title: 'Chía con mango', ingredients: ['chía', 'bebida de arroz', 'mango'] })
    const food = await start(saved)
    show(food, monday)
    fireEvent.click(within(screen.getByRole('list', { name: 'Comidas del día' }))
      .getByRole('button', { name: /Chía con mango/ }))
    const recipe = within(screen.getByRole('dialog', { name: 'Chía con mango' }))
    expect(recipe.getByText('bebida de arroz', { exact: true })).toBeVisible()
    expect(recipe.getByRole('list')).toHaveTextContent('Remueve la chía ya hidratada con la bebida de arroz.')
  })

  it('distingue las fechas de inicio y fin y deja de pausar el lunes, incluso al cambiar de año', () => {
    const rules = [pause, permanent]
    expect(exclusionsOn(rules, monday)).toEqual({ active: [permanent], scheduled: [pause], expired: [] })
    expect(exclusionsOn(rules, wednesday).active).toEqual(rules)
    expect(exclusionsOn(rules, sunday).active).toEqual(rules)
    expect(exclusionsOn(rules, next)).toEqual({ active: [permanent], scheduled: [], expired: [pause] })
    expect(sundayOf(sunday)).toBe(sunday)
    expect(sundayOf('2028-02-29')).toBe('2028-03-05')
  })

  it('ofrece solo platos e ingredientes compatibles, sin duplicar opciones ni reactivar una alergia', () => {
    const profile = {
      ...first, diet: 'Vegetariana', allergies: ['Gluten'], intolerances: ['leche'],
      professionalAvoid: ['yuca'], exclusions: [pause, permanent],
    }
    const options = exclusionOptions(profile, sunday)
    expect(options.ingredient).not.toContain('huevo')
    expect(options.dish).not.toContain('Huevos con tomate')
    expect(options.dish).toEqual([...new Set(options.dish)])
    expect(options.ingredient).toEqual([...new Set(options.ingredient)])
    const eligible = exclusionOptions(profile, next)
    expect(eligible.dish).toContain('Huevos con tomate')
    expect(eligible.ingredient).toContain('huevo')
    for (const name of ['pollo', 'pescado', 'avena', 'pan de trigo', 'leche', 'yogur de leche', 'casabe']) {
      expect(eligible.ingredient).not.toContain(name)
    }
  })

  it('pausa un ingrediente fuera de los platos del día y permite revertir solo esa pausa sin tocar el diario', async () => {
    const input = source()
    const base = await start(input)
    const menu = ready(await base.change({ type: 'exclude', rule: permanent }))
    expect(menu.day(wednesday).planned.flatMap(m => m.ingredients)).not.toContain('huevo')
    const draft = menu.draft(menu.day('2027-01-01').planned[0].id)
    const review = menu.review({ ...draft, estimatedKcal: 75, ingredientsVerified: true })
    const before = ready(await menu.confirm(review, true))
    show(before, wednesday)
    click('Excluir plato o ingrediente')
    expect(screen.getByRole('button', { name: 'Esta semana no' })).toBeDisabled()
    choose('Ingrediente', 'huevo')
    expect(screen.getByText(/Hasta el domingo/)).toHaveTextContent(/3.*2027/)
    click('Esta semana no')
    await closed()
    const updated = ready(await loadFood(input))
    expect(updated.plan.exclusions).toEqual([permanent, pause])
    expect(updated.day(monday).planned[0].ingredients).toContain('huevo')
    for (const day of updated.plan.menu.days.slice(2, 7)) {
      expect(day.dishes.flatMap(d => d.ingredients)).not.toContain('huevo')
    }
    expect(updated.diary).toEqual(before.diary)
    expect(updated.purchases).not.toEqual(before.purchases)
    click(/Volver a incluir huevo/)
    await waitFor(() => expect(screen.queryByText(/Volver a incluir huevo/)).not.toBeInTheDocument())
    const restored = ready(await loadFood(input))
    expect(restored.plan.exclusions).toEqual([permanent])
    expect(restored.diary).toEqual(before.diary)
    expect(restored.purchases).toEqual(before.purchases)
    expect(restored.plan.menu).toEqual(before.plan.menu)
  })

  it('retira un plato de las sugerencias futuras, conserva sus ingredientes y permite recuperarlo en otra semana', async () => {
    const input = source()
    show(await start(input), monday)
    click('Excluir plato o ingrediente')
    choose('Ingrediente', 'aguacate')
    choose('Dejar de sugerir', 'dish')
    expect(screen.getByRole('button', { name: 'No me gusta' })).toBeDisabled()
    choose('Plato', permanent.name)
    click('No me gusta')
    await closed()
    expect(screen.getByRole('button', { name: /Volver a incluir Casabe con aguacate/ }))
      .toHaveTextContent(/Plato.*No me gusta/)
    const stored = ready(await loadFood(input))
    expect(stored.plan.exclusions).toEqual([permanent])
    expect(stored.plan.menu.days.flatMap(d => d.dishes.map(m => m.title))).not.toContain(permanent.name)
    expect(stored.purchases.general.map(item => item.ingredient)).toContain('aguacate')
    cleanup()
    const following = source(example, next)
    const pending = await loadFood(following)
    show(pending, next)
    expect(screen.getByText(/Confirma las porciones para modificar/)).toBeVisible()
    expect(screen.queryByRole('button', { name: /Volver a incluir/ })).not.toBeInTheDocument()
    cleanup()
    show(await pending.change({ type: 'portions', portions: 1 }), next)
    click(/Volver a incluir Casabe con aguacate/)
    await waitFor(() => expect(screen.getByText(/0 activas/)).toBeVisible())
    expect(ready(await loadFood(following)).plan.exclusions).toEqual([])
  })

  it('comparte las fechas entre receta y preferencias y separa pausas programadas y terminadas', async () => {
    const input = source()
    show(await start(input), wednesday)
    click(/^Desayuno · Mangú con cebolla/)
    click('Preferencias')
    choose('Dejar de sugerir', 'cebolla')
    click('Esta semana no')
    await closed()
    const saved = ready(await loadFood(input))
    expect(saved.plan.exclusions).toEqual([{ ...pause, name: 'cebolla' }])
    cleanup()
    show(saved, next)
    expect(screen.getByText(/0 activas/)).toBeVisible()
    fireEvent.click(screen.getByText(/Pausas terminadas/))
    expect(screen.getByRole('button', { name: /Quitar pausa anterior de cebolla/ })).toBeVisible()
    cleanup()
    show(saved, monday)
    expect(screen.getByText('Programadas')).toBeVisible()
    click(/Cancelar exclusión de cebolla/)
    await waitFor(() => expect(screen.queryByText('Programadas')).not.toBeInTheDocument())
    expect(ready(await loadFood(input)).plan.exclusions).toEqual([])
  })

  it.each([
    ['dish', 'Manzana', 'Esta semana no', 'week'],
    ['ingredient', 'manzana', 'No me gusta', 'permanent'],
  ] as const)('distingue el plato Manzana del ingrediente en la avena al elegir %s', async (kind, name, action, duration) => {
    const input = source()
    show(await start(input), monday)
    click(/^Merienda de la mañana · Manzana/)
    click('Preferencias')
    if (kind === 'ingredient') choose('Dejar de sugerir', name)
    click(action)
    await closed()
    const changed = ready(await loadFood(input))
    expect(changed.plan.exclusions).toEqual([{ kind, name, from: monday, duration }])
    expect(changed.day(monday).planned[1].title).not.toBe('Manzana')
    const breakfast = changed.day('2026-12-29').planned[0]
    expect(breakfast.ingredients.includes('manzana')).toBe(kind === 'dish')
    const snack = changed.day(next).planned[1]
    const titles = [snack, ...changed.alternatives(snack.id)].map(item => item.title)
    expect(titles.includes('Manzana')).toBe(duration === 'week')
  })

  it('no guarda una exclusión si deja la merienda sin opciones', async () => {
    const input = source({ ...example, dislikedFoods: [
      'guineo maduro', 'lechosa', 'mango', 'piña', 'melón', 'sandía', 'mandarina', 'uvas', 'naranja', 'pera',
    ] })
    const food = await start(input)
    show(food, monday)
    click('Excluir plato o ingrediente')
    choose('Ingrediente', 'manzana')
    click('No me gusta')
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(/Sin opciones compatibles/)
    const restored = ready(await loadFood(input))
    expect(restored.plan.exclusions).toEqual([])
    expect(restored.plan.menu).toEqual(food.plan.menu)
  })
})
