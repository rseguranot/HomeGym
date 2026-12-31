// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Plan } from '../../src/contracts'
import type { AccountResult } from '../../src/contracts/accounts'
import { useWeeklyFeedback } from '../../src/ui/weekSummary'

const current: Plan = { profileId: 'eva', revision: 1, monday: '2027-01-25', days: [], reason: '' }
function result(active: Plan): AccountResult {
  const profile = { id: active.profileId, email: 'eva@example.test', name: 'Eva' }
  return {
    view: { status: 'active', ...profile, snapshot: { active, profile, answers: {}, step: 0, revision: 1 } },
    weeklyFeedback: [],
  }
}

afterEach(cleanup)

it('descarta respuestas de otro perfil, revisión o semana y permite seguir sin conexión', async () => {
  for (const change of [{ profileId: 'juan' }, { revision: 2 }, { monday: '2027-02-01' }, null]) {
    const remote = vi.fn(async () => {
      if (!change) throw new Error('Sin conexión')
      return result({ ...current, ...change })
    })
    const hook = renderHook(() => useWeeklyFeedback(current, remote))
    await waitFor(() => expect(hook.result.current).toBeNull())
    expect(remote).toHaveBeenCalledWith({ type: 'weeklyFeedback' }, expect.any(AbortSignal))
    hook.unmount()
  }
})

it('ignora la respuesta tardía de la cuenta previa y no consulta en la demo', async () => {
  let resolve!: (value: AccountResult) => void
  const delayed = new Promise<AccountResult>(done => { resolve = done })
  const other = { ...current, profileId: 'juan' }
  const remote = vi.fn().mockReturnValueOnce(delayed).mockResolvedValueOnce(result(other))
  const hook = renderHook((plan: Plan) => useWeeklyFeedback(plan, remote), { initialProps: current })
  hook.rerender(other)
  expect(remote.mock.calls[0][1].aborted).toBe(true)
  await waitFor(() => expect(hook.result.current).toEqual([]))
  await act(async () => resolve(result(current)))
  expect(hook.result.current).toEqual([])
  expect(renderHook(() => useWeeklyFeedback(current)).result.current).toEqual([])
  expect(remote).toHaveBeenCalledTimes(2)
})

it('vuelve a consultar al recuperar la red y agrupa eventos de reanudación simultáneos', async () => {
  const remote = vi.fn().mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValueOnce(result(current))
  const hook = renderHook(() => useWeeklyFeedback(current, remote))
  await waitFor(() => expect(hook.result.current).toBeNull())
  await act(async () => {
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('pageshow'))
  })
  expect(hook.result.current).toEqual([])
  expect(remote).toHaveBeenCalledTimes(2)
})

it('al reconectar descarta la lectura anterior aunque termine después de la nueva', async () => {
  let release!: (value: AccountResult) => void
  const delayed = new Promise<AccountResult>(resolve => { release = resolve })
  const remote = vi.fn().mockReturnValueOnce(delayed).mockResolvedValueOnce(result(current))
  const hook = renderHook(() => useWeeklyFeedback(current, remote))
  await act(async () => {
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('focus'))
  })
  expect(remote).toHaveBeenCalledTimes(2)
  expect(remote.mock.calls[0][1].aborted).toBe(true)
  expect(hook.result.current).toEqual([])
  await act(async () => release(result({ ...current, revision: 0 })))
  expect(hook.result.current).toEqual([])
})
