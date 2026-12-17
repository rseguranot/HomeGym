// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDeviceMusic, type DeviceMusic } from '../../src/integration/audio-device'
import { openWorkout } from '../../src/integration/workout'
import * as music from '../../src/training/music'
import { generatePlan } from '../../src/domain/plan'
import { example } from '../domain/example'

// Todos los dispositivos son dobles. No se conectan altavoces ni síntesis de voz.
const devices: DeviceMusic[] = []
function open() {
  const device = openDeviceMusic()
  devices.push(device)
  return device
}

beforeEach(() => {
  vi.stubGlobal('AudioContext', undefined)
  vi.stubGlobal('webkitAudioContext', undefined)
  vi.stubGlobal('speechSynthesis', undefined)
})

afterEach(async () => {
  await Promise.all(devices.splice(0).map(device => device.release()))
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { resolve, promise }
}

function setup(state = 'running', api = 'AudioContext') {
  const context = {
    state,
    resume: vi.fn(async () => { context.state = 'running' }),
    suspend: vi.fn(async () => { context.state = 'suspended' }),
    close: vi.fn(async () => { context.state = 'closed' }),
  }
  const created = vi.fn()
  vi.stubGlobal(api, class {
    constructor() {
      created()
      return context
    }
  })
  const player = { play: vi.fn(), stop: vi.fn(), volume: 0.5 }
  const factory = vi.spyOn(music, 'createMusic').mockReturnValue(player)
  return { context, created, player, factory }
}

describe('Música del dispositivo durante un entrenamiento', () => {
  it('conecta createMusic al contexto simulado y detiene la fuente al desmontar', async () => {
    const source = { connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() }
    const close = vi.fn(async () => {})
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      currentTime = 1
      destination = {}
      close = close
      createChannelSplitter() { return { connect: vi.fn() } }
      createGain() {
        return {
          connect: vi.fn(), disconnect: vi.fn(),
          gain: { value: 1, cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() },
        }
      }
      createBuffer(channels: number, length: number, sampleRate: number) {
        const data = Array.from({ length: channels }, () => new Float32Array(length))
        return { duration: length / sampleRate, getChannelData: (i: number) => data[i] }
      }
      createBufferSource() { return source }
    })
    const device = open()
    expect(source.start).not.toHaveBeenCalled()
    device.play('work', 1)
    device.play('rest', 1)
    expect(device.reason).toBeNull()
    expect(source.start).toHaveBeenCalledOnce()
    await device.release()
    expect(source.stop).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  })

  it('activa el contexto en el gesto y entrega solo la fase más reciente cuando esté listo', async () => {
    const { context, player, factory } = setup('suspended')
    const ready = deferred()
    context.resume.mockImplementationOnce(async () => {
      await ready.promise
      context.state = 'running'
    })
    const device = open()
    expect(context.resume).toHaveBeenCalledOnce()
    expect(factory).toHaveBeenCalledExactlyOnceWith(context)
    expect(device.reason).toMatch(/suspendida/)
    device.play('rest', 1)
    device.play('work', 0.75)
    expect(player.play).not.toHaveBeenCalled()
    ready.resolve()
    await vi.waitFor(() => expect(player.play).toHaveBeenCalledExactlyOnceWith('work', 0.75))
    expect(device.reason).toBeNull()
    device.play('cooldown', 0.5)
    expect(player.play).toHaveBeenLastCalledWith('cooldown', 0.5)
  })

  it('admite el constructor de WebKit y conserva los ajustes de volumen de la guía', async () => {
    const { context, player, created } = setup('running', 'webkitAudioContext')
    const device = open()
    expect(context.resume).not.toHaveBeenCalled()
    for (const level of [0.8, 0.2, 0.8, 0]) {
      device.volume = level
      expect(player.volume).toBe(level)
      expect(device.volume).toBe(level)
    }
    device.volume = 5
    expect(player.volume).toBe(1)
    device.volume = NaN
    expect(player.volume).toBe(0)
    device.stop()
    context.state = 'interrupted'
    const resumed = device.resume()
    expect(context.resume).toHaveBeenCalledOnce()
    expect(await resumed).toBe(true)
    expect(player.play).not.toHaveBeenCalled()
    expect(created).toHaveBeenCalledOnce()
  })

  it('un segundo inicio no crea otro contexto ni cierra el del entrenamiento en curso', async () => {
    const { context, created, player } = setup()
    const first = open()
    const duplicate = open()
    expect(duplicate.reason).toMatch(/Otro entrenamiento/)
    duplicate.play('work', 1)
    await duplicate.release()
    expect(player.play).not.toHaveBeenCalled()
    expect(context.close).not.toHaveBeenCalled()
    first.play('work', 1)
    expect(player.play).toHaveBeenCalledOnce()
    const ending = deferred()
    context.close.mockReturnValueOnce(ending.promise)
    const closing = first.release()
    expect(first.release()).toBe(closing)
    expect(open().reason).toMatch(/Otro entrenamiento/)
    expect(created).toHaveBeenCalledOnce()
    ending.resolve()
    await closing
    expect(context.close).toHaveBeenCalledOnce()
    expect(player.stop).toHaveBeenCalledOnce()
    expect(open().reason).toBeNull()
    expect(created).toHaveBeenCalledTimes(2)
  })

  it.each(['stop', 'release'] as const)('una activación tardía no reproduce música después de %s', async action => {
    const { context, player } = setup()
    const device = open()
    const ready = deferred()
    context.state = 'suspended'
    context.resume.mockImplementationOnce(async () => {
      await ready.promise
      context.state = 'running'
    })
    const pending = device.resume()
    device.play('work', 1)
    await device[action]()
    ready.resolve()
    await pending
    expect(player.play).not.toHaveBeenCalled()
    if (action === 'release') {
      device.play('work', 1)
      device.stop()
      device.volume = 0.9
      expect(await device.resume()).toBe(false)
      expect(player.play).not.toHaveBeenCalled()
      expect(player.volume).toBe(0.5)
      expect(context.close).toHaveBeenCalledOnce()
    }
  })

  it('permite reintentar desde Continuar si el dispositivo denegó el primer gesto', async () => {
    const { context, player, created } = setup('suspended')
    context.resume.mockRejectedValueOnce(new Error('Permiso denegado'))
    const device = open()
    await vi.waitFor(() => expect(device.reason).toMatch(/activar la música/))
    device.play('work', 0.5)
    expect(player.play).not.toHaveBeenCalled()
    expect(await device.resume()).toBe(true)
    expect(device.reason).toBeNull()
    expect(player.play).toHaveBeenCalledExactlyOnceWith('work', 0.5)
    expect(created).toHaveBeenCalledOnce()
  })

  it('una respuesta tardía de un intento anterior no interrumpe la activación más reciente', async () => {
    const { context, player } = setup()
    const device = open()
    context.state = 'suspended'
    const delay = deferred()
    context.resume.mockImplementationOnce(async () => {
      await delay.promise
      throw new Error('Interrupción anterior')
    })
    const first = device.resume()
    device.play('work', 1)
    expect(await device.resume()).toBe(true)
    delay.resolve()
    expect(await first).toBe(false)
    expect(device.reason).toBeNull()
    expect(player.play).toHaveBeenCalledOnce()
  })

  it('sin Web Audio conserva la interfaz y el motivo sin bloquear el entrenamiento', async () => {
    const device = open()
    expect(device.reason).toMatch(/Web Audio/)
    device.play('rest', 1)
    device.volume = 0.3
    expect(device.volume).toBe(0.3)
    device.stop()
    expect(await device.resume()).toBe(false)
    await device.release()
    expect(device.reason).toMatch(/Web Audio/)
  })

  it('tolera un constructor restringido y cierra el contexto si no se pudo crear la mezcla', async () => {
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('Bloqueado') } })
    expect(open().reason).toMatch(/iniciar/)
    const { context, factory } = setup()
    factory.mockImplementationOnce(() => { throw new Error('Sin nodos') })
    const device = open()
    expect(device.reason).toMatch(/iniciar/)
    await device.release()
    expect(context.close).toHaveBeenCalledOnce()
  })

  it('si falla el volumen o la detención libera los recursos sin propagar errores', async () => {
    const { context, player } = setup()
    const first = open()
    player.stop.mockImplementationOnce(() => { throw new Error('Fallo al detener') })
    first.stop()
    await first.release()
    expect(first.reason).toMatch(/detener/)
    expect(context.close).toHaveBeenCalledOnce()
    context.state = 'running'
    const second = open()
    Object.defineProperty(player, 'volume', { set() { throw new Error('Sin ganancia') } })
    second.volume = 0.1
    expect(second.reason).toMatch(/volumen/)
    await second.release()
    expect(context.close).toHaveBeenCalledTimes(2)
  })

  it('el controlador guarda, pausa y continúa aunque fallen la reproducción y el cierre de audio', async () => {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('navigator', {})
    const { player, context } = setup()
    player.play.mockImplementationOnce(() => { throw new Error('Sin salida') })
    context.close.mockRejectedValueOnce(new Error('Error al cerrar'))
    const device = open()
    const profile = { id: 'perfil-audio', name: 'Ana', email: 'ana@example.test' }
    const active = generatePlan(profile.id, example, 1, new Date(2026, 11, 14, 12))
    const onError = vi.fn()
    let now = 1000
    const workout = await openWorkout({
      snapshot: { profile, active, answers: example, step: 0, revision: 2 },
      profileId: profile.id, date: active.monday, deviceId: 'prueba',
      clock: () => now, manual: true, music: device, render: vi.fn(), onError,
    })
    try {
      expect(device.reason).toMatch(/reproducir/)
      now += 250
      expect((await workout.command({ type: 'pause' })).mode.type).toBe('paused')
      now += 1000
      expect(await device.resume()).toBe(false)
      await workout.command({ type: 'resume' })
      now += 250
      expect((await workout.tick()).activeMs).toBe(500)
      expect(player.play).toHaveBeenCalledOnce()
      expect(onError).not.toHaveBeenCalled()
    } finally {
      await workout.close()
      await device.release()
    }
    expect(context.close).toHaveBeenCalledOnce()
    expect(context.suspend).toHaveBeenCalledOnce()
  })
})
