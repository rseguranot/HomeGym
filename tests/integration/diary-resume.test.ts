// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AccountRejection } from '../../src/contracts/accounts'
import { readPendingMeals } from '../../src/integration/account-food'
import { loadFood } from '../../src/integration/food'
import type { AccountTransport } from '../../src/integration/sync'
import { useMeals } from '../../src/ui/FoodScreen'
import { breakfast, offline, ready, setup } from './account-food-fixture'

let hidden = false
beforeEach(() => {
  hidden = false
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function prepare(count = 1) {
  const { source, send } = await setup()
  let current = ready(await loadFood(source, offline))
  for (let i = 0; i < count; i++) current = ready(await current.confirm(breakfast(current, i), true))
  const { view } = source
  const open = (remote: AccountTransport) => renderHook(() => useMeals(view.snapshot!, view, false, remote))
  const pending = () => readPendingMeals(view.snapshot!.profile.id)
  return { send, open, pending, diary: current.diary }
}

function gate() {
  let release!: () => void
  const blocked = new Promise<void>(resolve => { release = resolve })
  return { blocked, release }
}

function hide() {
  hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('online'))
}
function resume() {
  hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('pageshow'))
  window.dispatchEvent(new Event('focus'))
}

it('si aparece una comida mientras se lee un diario vacío, comprueba la cuenta de nuevo antes de enviarla', async () => {
  const { source, send } = await setup()
  const local = ready(await loadFood(source, offline))
  let reads = 0
  const beforeSend: number[] = []
  const current = ready(await loadFood(source, async cmd => {
    if (cmd.type === 'saveMeal') beforeSend.push(reads)
    const result = await send(cmd)
    if (cmd.type === 'readDiary' && ++reads === 1) {
      await local.confirm(breakfast(local), true)
    }
    return result
  }))
  expect(beforeSend).toEqual([2])
  expect(current.diary.entries).toHaveLength(1)
  expect(current.pending).toHaveLength(0)
})

it('espera a que la pantalla esté visible para abrir el diario aunque vuelva la conexión', async () => {
  const { open, pending, diary, send } = await prepare()
  hidden = true
  const remote = vi.fn<AccountTransport>(send)
  const { result } = open(remote)
  await act(async () => {
    window.dispatchEvent(new Event('online'))
    await pending()
  })
  expect(remote).not.toHaveBeenCalled()
  act(resume)
  await waitFor(() => expect(result.current.food).toMatchObject({ diary, pending: [] }))
  expect(remote.mock.calls.map(([cmd]) => cmd.type).sort()).toEqual(['readDiary', 'readFood', 'saveMeal'])
})

it.each(['visibilitychange', 'pagehide'])('una lectura suspendida por %s no publica tras vencer la sesión', async reason => {
  const { open, send, pending, diary } = await prepare()
  const older = gate()
  let expired = false
  const remote = vi.fn<AccountTransport>(async command => {
    if (expired) throw new AccountRejection(401, 'Sesión vencida')
    const response = await send(command)
    // Simular un transporte que entrega la respuesta vieja incluso al cancelar.
    if (command.type === 'readDiary') await older.blocked
    return response
  })
  const first = open(remote)
  await waitFor(() => expect(remote).toHaveBeenCalledTimes(2))
  act(() => {
    if (reason === 'visibilitychange') hide()
    else {
      window.dispatchEvent(new Event('pagehide'))
      window.dispatchEvent(new Event('online'))
    }
  })
  expect(remote.mock.calls.every(([, signal]) => signal?.aborted)).toBe(true)
  expired = true
  act(resume)
  await waitFor(() => expect(first.result.current.error).toBe('Sesión vencida'))
  await act(async () => {
    older.release()
    await pending()
  })
  expect(first.result.current.food).toBeUndefined()
  expect(remote.mock.calls.some(([cmd]) => cmd.type === 'saveMeal')).toBe(false)
  expect(await pending()).toMatchObject([{ localOnly: true }])
  first.unmount()
  const restored = open(send)
  await waitFor(() => expect(restored.result.current.food).toMatchObject({ diary, pending: [] }))
})

it('un guardado local tardío no vuelve a mostrar pendientes que ya se enviaron al recuperar la red', async () => {
  const { open, send, pending } = await prepare()
  let online = false
  const remote = vi.fn<AccountTransport>(command => online ? send(command) : offline())
  const { result } = open(remote)
  await waitFor(() => expect(result.current.food).toMatchObject({ status: 'ready', offline: true }))
  const { food, saved } = result.current
  const local = ready(food!)
  const late = ready(await local.confirm(breakfast(local, 1), true))
  expect(late.pending).toHaveLength(2)
  online = true
  act(() => window.dispatchEvent(new Event('online')))
  const updated = { diary: late.diary, offline: false, pending: [] }
  await waitFor(() => expect(result.current.food).toMatchObject(updated))
  // El editor termina de entregar la copia sin red tras el refresco automático.
  act(() => saved(late))
  await act(async () => { expect(await pending()).toEqual([]) })
  expect(result.current.food).toMatchObject(updated)
  expect(remote.mock.calls.filter(([cmd]) => cmd.type === 'saveMeal')).toHaveLength(2)
})

it('aplaza la recarga de una confirmación si la pantalla se oculta durante el guardado local', async () => {
  const { open, send, pending } = await prepare(0)
  let online = false
  const remote = vi.fn<AccountTransport>(command => online ? send(command) : offline())
  const { result } = open(remote)
  await waitFor(() => expect(result.current.food).toMatchObject({ status: 'ready', offline: true }))
  const { food, saved } = result.current
  const local = ready(food!)
  remote.mockClear()
  const saving = local.confirm(breakfast(local), true)
  act(hide)
  online = true
  await waitFor(async () => expect(await pending()).toMatchObject([{ localOnly: true }]))
  expect(remote).not.toHaveBeenCalled()
  await act(async () => {
    resume()
    saved(await saving)
  })
  await waitFor(() => expect(result.current.food).toMatchObject({ diary: { revision: 1 }, offline: false, pending: [] }))
  expect(remote.mock.calls.filter(([cmd]) => cmd.type === 'saveMeal')).toHaveLength(1)
})

it('interrumpir la consulta posterior a una confirmación no repite la escritura aceptada', async () => {
  const { open, send } = await prepare(0)
  const reading = gate()
  const paused = gate()
  let slow = false
  const remote = vi.fn<AccountTransport>(async command => {
    const value = await send(command)
    if (slow && command.type === 'readDiary') {
      reading.release()
      await paused.blocked
    }
    return value
  })
  const { result } = open(remote)
  await waitFor(() => expect(result.current.food?.status).toBe('ready'))
  const { food, saved } = result.current
  const local = ready(food!)
  slow = true
  const saving = local.confirm(breakfast(local), true)
  await reading.blocked
  act(hide)
  slow = false
  paused.release()
  await act(async () => {
    resume()
    saved(await saving)
  })
  await waitFor(() => expect(result.current.food).toMatchObject({ diary: { revision: 1 }, pending: [] }))
  expect(remote.mock.calls.filter(([cmd]) => cmd.type === 'saveMeal')).toHaveLength(1)
})

it('al cerrar la vista suspendida termina la espera sin reenviar la confirmación al abrir otra', async () => {
  const { open, pending } = await prepare(0)
  const remote = vi.fn<AccountTransport>(offline)
  const { result, unmount } = open(remote)
  await waitFor(() => expect(result.current.food?.status).toBe('ready'))
  const local = ready(result.current.food!)
  remote.mockClear()
  const saving = local.confirm(breakfast(local), true)
  act(hide)
  await waitFor(async () => expect(await pending()).toMatchObject([{ localOnly: true }]))
  unmount()
  act(resume)
  await expect(saving).rejects.toMatchObject({ name: 'AbortError' })
  expect(remote).not.toHaveBeenCalled()
  expect(await pending()).toMatchObject([{ localOnly: true }])
})

it('si se suspende durante el primer guardado, comprueba el acuse antes de enviar la siguiente comida', async () => {
  const { open, pending, send, diary } = await prepare(2)
  const first = gate()
  const receipt = gate()
  const remote = vi.fn<AccountTransport>(async command => {
    const result = await send(command)
    if (command.type === 'saveMeal' && command.revision === 0) {
      first.release()
      await receipt.blocked
    }
    return result
  })
  const page = open(remote)
  await first.blocked
  act(hide)
  await act(async () => {
    receipt.release()
    await pending()
  })
  act(resume)
  await waitFor(() => expect(page.result.current.food).toMatchObject({ diary, pending: [] }))
  const order = remote.mock.calls.map(([cmd]) => cmd.type)
  expect(order.filter(type => type === 'saveMeal')).toHaveLength(2)
  expect(order.slice(order.indexOf('saveMeal') + 1, order.lastIndexOf('saveMeal')).sort())
    .toEqual(['readDiary', 'readFood'])
})
