// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { holdUpdates, observeTraining, trainingBusy } from '../../src/updates/guard'
import { simulatorChanged, watchSimulator } from '../../src/updates/simulator'

const current = '/assets/index-a.js'
const tag = (id: string) => '<script type="module" crossorigin src="/assets/index-' + id + '.js"></script>'

afterEach(() => {
  document.head.querySelector('script[type="module"]')?.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('espera la última operación y tolera liberar dos veces', async () => {
  const notify = vi.fn()
  const stop = observeTraining(notify)
  const first = holdUpdates()
  const last = holdUpdates()
  first()
  first()
  await Promise.resolve()
  expect(trainingBusy()).toBe(true)
  expect(notify).toHaveBeenCalledTimes(1)
  last()
  await Promise.resolve()
  expect(trainingBusy()).toBe(false)
  expect(notify).toHaveBeenCalledTimes(2)
  stop()
})

it('solo considera un módulo de entrada local distinto', () => {
  expect(simulatorChanged(current, tag('new_1-2'))).toBe(true)
  for (const html of [tag('a'), '', tag('b') + tag('c'), tag('../b'), tag('b').replace('/assets', 'https://otro.invalid/assets'), ' '.repeat(32768) + tag('b')]) {
    expect(simulatorChanged(current, html)).toBe(false)
  }
})

it('reintenta al recuperar conexión y cancela consultas pendientes al salir', async () => {
  vi.useFakeTimers()
  document.head.insertAdjacentHTML('beforeend', tag('a'))
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const request = vi.fn().mockImplementation((_path: string, init: RequestInit) =>
    new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error()))))
  vi.stubGlobal('fetch', request)
  const offer = vi.fn()
  const stop = watchSimulator(offer)
  await vi.advanceTimersByTimeAsync(900000)
  expect(request).not.toHaveBeenCalled()
  online.mockReturnValue(true)
  window.dispatchEvent(new Event('online'))
  window.dispatchEvent(new Event('focus'))
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith('/index.html', expect.objectContaining({
    credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
  }))
  await vi.advanceTimersByTimeAsync(8000)
  expect(request.mock.calls[0][1].signal.aborted).toBe(true)
  expect(offer).not.toHaveBeenCalled()
  request.mockResolvedValueOnce(new Response(tag('b'), { headers: { 'content-type': 'text/html' } }))
  await vi.advanceTimersByTimeAsync(892000)
  expect(offer).toHaveBeenCalledWith(true)
  window.dispatchEvent(new Event('focus'))
  stop?.()
  expect(request.mock.calls[2][1].signal.aborted).toBe(true)
  await vi.advanceTimersByTimeAsync(900000)
  expect(request).toHaveBeenCalledTimes(3)
})
