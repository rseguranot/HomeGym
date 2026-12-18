// @vitest-environment node
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginDeviceWorkout, type DeviceWorkout } from '../../src/integration/device-workout'
import { planSession, trainingStore, type Session } from '../../src/training'

// Usar los dos controladores reales. Ningún doble abre dispositivos ni inicia audio.
const { music, microphone, audio, openInput } = vi.hoisted(() => ({
  music: {
    volume: 0.5, play: vi.fn(), stop: vi.fn(), resume: vi.fn(async () => {}),
    release: vi.fn(async () => {}),
  },
  microphone: { start: vi.fn(async () => true), stop: vi.fn(() => true), release: vi.fn() },
  audio: { guide: vi.fn(), stop: vi.fn(), setVolumes: vi.fn(), volumes: { voice: 1, music: 0.5 } },
  openInput: vi.fn(),
}))

vi.mock('../../src/integration/audio-device', () => ({ openDeviceMusic: () => music }))
vi.mock('../../src/integration/local-commands', () => ({ openLocalCommands: openInput }))
vi.mock('../../src/integration/sync', () => ({ trainingFinished: 'prueba-fin' }))
vi.mock('../../src/integration/prepare', () => ({
  prepareWorkout: () => plan, prepareAccountWorkout: () => plan,
}))
vi.mock('../../src/training', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/training')>(),
  openTrainingAudio: async () => audio,
}))

const plan = planSession({
  id: 'rutina-1', title: 'Prueba', time: '08:00', minutes: 1, exercises: ['Media sentadilla'],
}, {
  gender: 'Femenino', goal: 'Ganar fuerza', location: 'Casa',
  equipment: ['Sin equipo'], limitations: ['Sin restricciones'],
})
const snapshot = {
  profile: { id: 'perfil-1', name: 'Prueba', email: 'perfil@example.test' },
  revision: 0, answers: {}, step: 0,
}
const render = vi.fn()
const options = {
  date: '2026-12-14', deviceId: 'dispositivo-1', manual: true, clock: () => 1_000,
  onError: vi.fn(), onVoiceNotice: vi.fn(), render,
}
const demo = { ...options, mode: 'demo', snapshot, profileId: snapshot.profile.id } as const
let page: EventTarget & { hidden: boolean }
let device: Awaited<ReturnType<typeof beginDeviceWorkout>> | undefined

async function begin(input: DeviceWorkout = demo) {
  device = await beginDeviceWorkout(input)
  return device
}

beforeEach(() => {
  vi.clearAllMocks()
  page = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', page)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } })
  vi.stubGlobal('indexedDB', new IDBFactory())
  openInput.mockReturnValue(microphone)
})

afterEach(async () => {
  vi.useRealTimers()
  await device?.close().catch(() => {})
  device = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Ciclo de vida del entrenamiento en el dispositivo', () => {
  it.each(['demo', 'account'] as const)('en %s solo empieza a escuchar tras la acción explícita', async mode => {
    const { name, email } = snapshot.profile
    const account: DeviceWorkout = { ...options, mode: 'account', view: { status: 'active', snapshot, name, email } }
    const current = await begin(mode === 'demo' ? demo : account)
    expect(music.play).toHaveBeenCalledWith('work', 1)
    expect(microphone.start).not.toHaveBeenCalled()
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
    await current.command({ type: 'pause' })
    await current.command({ type: 'resume' })
    expect(microphone.start).not.toHaveBeenCalled()
    expect(await current.listen()).toBe(true)
    expect(microphone.start).toHaveBeenCalledOnce()
    current.stopListening()
    expect(microphone.stop).toHaveBeenCalled()
  })

  it('detiene ambos canales al iniciar el cierre y no escucha durante o después de la valoración', async () => {
    const current = await begin()
    await current.listen()
    await current.command({ type: 'finish' })
    await current.command({ type: 'confirm' })
    expect(current.session.mode.type).toBe('closing')
    expect(microphone.stop).toHaveBeenCalled()
    expect(music.stop).toHaveBeenCalled()
    expect(audio.stop).toHaveBeenCalled()
    expect(await current.listen()).toBe(false)
    await current.command({ type: 'feedback', feedback: { feeling: 'Bien', difficulty: 'Adecuada' } })
    expect(current.session.mode.type).toBe('finished')
    expect(await current.listen()).toBe(false)
    expect(microphone.start).toHaveBeenCalledOnce()
    await current.close()
    expect(microphone.release).toHaveBeenCalledOnce()
    expect(music.release).toHaveBeenCalledOnce()
  })

  it('al terminar el último bloque por reloj corta la escucha y la música sin otro gesto', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let now = 1_000
    let ended!: () => void
    const closing = new Promise<void>(resolve => { ended = resolve })
    const current = await begin({
      ...demo, manual: false, clock: () => now,
      render(session: Session) {
        if (session.mode.type === 'closing') ended()
      },
    })
    await current.listen()
    now += plan.durationMs
    vi.advanceTimersByTime(250)
    await closing
    expect(current.session.mode.type).toBe('closing')
    expect(microphone.stop).toHaveBeenCalled()
    expect(music.stop).toHaveBeenCalled()
    expect(audio.stop).toHaveBeenCalled()
    expect(await current.listen()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    await current.close()
    expect(microphone.release).toHaveBeenCalled()
    expect(music.release).toHaveBeenCalled()
  })

  it.each(['botón', 'reloj'])('retira el micrófono si falla el guardado desde %s', async source => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const error = new Error('Guardado interrumpido')
    const current = await begin({ ...demo, manual: source === 'botón' })
    await current.listen()
    vi.spyOn(trainingStore, 'step').mockRejectedValueOnce(error)

    if (source === 'botón') {
      await expect(current.command({ type: 'pause' })).rejects.toBe(error)
    } else {
      await vi.advanceTimersByTimeAsync(250)
      expect(demo.onError).toHaveBeenCalledWith(error)
    }

    expect(microphone.stop).toHaveBeenCalledOnce()
    expect(demo.onVoiceNotice).toHaveBeenLastCalledWith(expect.stringContaining('Terminó la escucha local'))
    expect(await current.listen()).toBe(false)
    expect(microphone.start).toHaveBeenCalledOnce()
  })

  it('libera la música si falla la apertura antes de crear el micrófono', async () => {
    const error = new Error('No se pudo recuperar la sesión')
    vi.spyOn(trainingStore, 'restore').mockRejectedValueOnce(error)
    await expect(begin()).rejects.toBe(error)
    expect(openInput).not.toHaveBeenCalled()
    expect(music.release).toHaveBeenCalledOnce()
    expect(music.play).not.toHaveBeenCalled()
    expect(microphone.start).not.toHaveBeenCalled()
    await begin()
  })

  it('cierra el controlador y libera la música si falla la preparación de las órdenes locales', async () => {
    const error = new Error('No se pudo preparar la entrada')
    openInput.mockImplementationOnce(() => { throw error })
    await expect(begin()).rejects.toBe(error)
    expect(music.play).toHaveBeenCalledOnce()
    expect(music.stop).toHaveBeenCalled()
    expect(music.release).toHaveBeenCalledOnce()
    expect(audio.stop).toHaveBeenCalled()
    expect(microphone.start).not.toHaveBeenCalled()
    const reopened = await begin()
    expect(reopened.session.mode.type).toBe('paused')
  })

  it('si falla la primera presentación detiene el audio y elimina los escuchadores antes de reabrir', async () => {
    const error = new Error('Presentación interrumpida')
    render.mockImplementationOnce(() => { throw error })
    await expect(begin()).rejects.toBe(error)
    expect(music.stop).toHaveBeenCalled()
    expect(music.release).toHaveBeenCalledOnce()
    expect(openInput).not.toHaveBeenCalled()
    const step = vi.spyOn(trainingStore, 'step')
    window.dispatchEvent(new Event('pagehide'))
    await begin()
    expect(step).not.toHaveBeenCalled()
  })

  it.each([false, true])('dos cierres liberan una sola vez, con fallo de guardado %s', async fail => {
    const current = await begin()
    await current.listen()
    const step = vi.spyOn(trainingStore, 'step')
    if (fail) step.mockRejectedValueOnce(new Error('Guardado interrumpido'))
    const closed = current.close()
    expect(current.close()).toBe(closed)
    expect(microphone.release).toHaveBeenCalledOnce()
    expect(music.stop).toHaveBeenCalled()
    if (fail) await expect(closed).rejects.toThrow('Guardado interrumpido')
    else await expect(closed).resolves.toMatchObject({ mode: { type: 'paused' } })
    expect(music.release).toHaveBeenCalledOnce()
    expect(step).toHaveBeenCalledOnce()
    expect(await current.listen()).toBe(false)
    expect(microphone.start).toHaveBeenCalledOnce()
    await expect(current.command({ type: 'resume' })).rejects.toThrow()
    expect(music.resume).not.toHaveBeenCalled()
    microphone.stop.mockClear()
    window.dispatchEvent(new Event('pagehide'))
    expect(microphone.stop).not.toHaveBeenCalled()
    expect(step).toHaveBeenCalledOnce()
  })

  it('si se abre en segundo plano no reproduce ni pide acceso hasta volver y actuar explícitamente', async () => {
    page.hidden = true
    const current = await begin()
    expect(current.session.mode.type).toBe('paused')
    expect(await current.listen()).toBe(false)
    window.dispatchEvent(new Event('pageshow'))
    expect(await current.listen()).toBe(false)
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
    expect(music.play).not.toHaveBeenCalled()
    expect(microphone.start).not.toHaveBeenCalled()
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
    await current.command({ type: 'resume' })
    expect(music.play).toHaveBeenCalledOnce()
    expect(microphone.start).not.toHaveBeenCalled()
    expect(await current.listen()).toBe(true)
  })

  it.each(['visibilitychange', 'pagehide', 'ambos'])('al salir por %s corta la escucha y la música sin reactivarlas al volver',
    async event => {
      const current = await begin()
      await current.listen()
      const step = vi.spyOn(trainingStore, 'step')
      if (event !== 'pagehide') {
        page.hidden = true
        page.dispatchEvent(new Event('visibilitychange'))
      }
      if (event !== 'visibilitychange') window.dispatchEvent(new Event('pagehide'))
      // Los canales se detienen antes de que se complete el guardado asíncrono.
      // El adaptador de voz también puede recibir estos eventos y repetir stop.
      expect(microphone.stop).toHaveBeenCalled()
      expect(music.stop).toHaveBeenCalled()
      expect(audio.stop).toHaveBeenCalled()
      expect(await current.listen()).toBe(false)
      await expect(current.command({ type: 'resume' })).rejects.toThrow()
      await expect(current.command({ type: 'restart' })).rejects.toThrow()
      expect(music.resume).not.toHaveBeenCalled()
      await vi.waitFor(() => expect(current.session.mode.type).toBe('paused'))
      expect(step).toHaveBeenCalledOnce()
      expect(step.mock.calls[0][2].type).toBe('close')
      page.hidden = false
      page.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('pageshow'))
      expect(microphone.start).toHaveBeenCalledOnce()
      expect(music.play).toHaveBeenCalledOnce()
      expect(current.session.mode.type).toBe('paused')
    })
})
