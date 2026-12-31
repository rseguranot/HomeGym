import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { forgetAccountFood, mealQueue, readPendingMeals, withMealTurn } from '../../src/integration/account-food'
import { loadFood } from '../../src/integration/food'
import { breakfast, offline, ready, setup } from './account-food-fixture'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const check = () => {}
function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

async function pending() {
  const { source } = await setup()
  const local = ready(await loadFood(source, offline))
  await local.confirm(breakfast(local), true)
  const id = local.diary.profileId
  const original = await readPendingMeals(id)
  const read = (token: string) => mealQueue(id, 0, check, undefined, token)
  return { id, original, read }
}

it('una pestaña vencida no puede cambiar la cola ni liberar el turno de la siguiente', async () => {
  const { id, original, read } = await pending()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000)
  const entered = gate()
  const finish = gate()
  let newTurn!: Promise<void>
  let latest = ''
  await withMealTurn(id, undefined, check, async first => {
    // Simular la pausa del proceso mientras avanza el reloj del dispositivo.
    clock.mockReturnValue(110_000)
    newTurn = withMealTurn(id, undefined, check, async next => {
      latest = next
      entered.release()
      await finish.wait
    })
    await entered.wait
    expect(latest).not.toBe(first)
    await expect(mealQueue(id, 0, check, () => [], first)).rejects.toThrow('cambió')
  })
  try {
    expect(await read(latest)).toEqual(original)
  } finally {
    finish.release()
    await newTurn
  }
  await expect(read(latest)).rejects.toThrow('cambió')
  expect(await readPendingMeals(id)).toEqual(original)
})

it('la espera se cancela sin tocar la reserva de quien está enviando', async () => {
  const { id, original, read } = await pending()
  await withMealTurn(id, undefined, check, async current => {
    const abort = new AbortController()
    const next = vi.fn(async () => {})
    const waiting = gate()
    const task = withMealTurn(id, abort.signal, () => {
      abort.signal.throwIfAborted()
      waiting.release()
    }, next)
    await waiting.wait
    abort.abort()
    await expect(task).rejects.toMatchObject({ name: 'AbortError' })
    expect(next).not.toHaveBeenCalled()
    expect(await read(current)).toEqual(original)
  })
})

it('cancelar una lectura cede el turno aunque el transporte tarde en terminar', async () => {
  const { id, read, original } = await pending()
  const abort = new AbortController()
  const finish = gate()
  const entered = gate()
  const first = withMealTurn(id, abort.signal, check, async () => {
    entered.release()
    await finish.wait
  })
  await entered.wait
  abort.abort()
  try {
    await withMealTurn(id, undefined, check, async next => {
      finish.release()
      await first
      expect(await read(next)).toEqual(original)
    })
  } finally {
    finish.release()
    await first
  }
})

it('separar los turnos por perfil permite sincronizar otra cuenta y respeta una baja', async () => {
  const first = await pending()
  const other = await pending()
  expect(other.id).not.toBe(first.id)
  await withMealTurn(first.id, undefined, check, async token => {
    await withMealTurn(other.id, undefined, check, async otherToken => {
      await forgetAccountFood(first.id)
      await expect(first.read(token)).rejects.toThrow('cambió')
      expect(await other.read(otherToken)).toEqual(other.original)
    })
  })
  expect(await readPendingMeals(first.id)).toEqual([])
  expect(await readPendingMeals(other.id)).toEqual(other.original)
})
