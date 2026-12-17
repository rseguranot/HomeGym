// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createMusic } from '../../src/training/music'
import { openTrainingAudio } from '../../src/training/audio'
import { startSession, stepSession } from '../../src/training/session'
import { plan } from './device'

// Solo memoria y reloj manual. No se crea ningún AudioContext del sistema.
function gainNode() {
  return {
    connect: vi.fn(), disconnect: vi.fn(),
    gain: {
      value: 1, cancelScheduledValues: vi.fn(),
      setTargetAtTime: vi.fn((_target: number, _at: number, _timeConstant: number) => {}),
    },
  }
}

function sourceNode() {
  return {
    connect: vi.fn(), disconnect: vi.fn(), loop: false, buffer: null as AudioBuffer | null,
    start: vi.fn((_at: number, _offset: number) => {}), stop: vi.fn((_at: number) => {}),
    onended: null as (() => void) | null,
  }
}

function setup() {
  const gains: ReturnType<typeof gainNode>[] = []
  const sources: ReturnType<typeof sourceNode>[] = []
  const splitter = { connect: vi.fn() }
  const clock = {
    currentTime: 10, destination: {}, createChannelSplitter: () => splitter,
    createGain() {
      const node = gainNode()
      gains.push(node)
      return node
    },
    createBufferSource() {
      const source = sourceNode()
      sources.push(source)
      return source
    },
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length))
      return { duration: length / sampleRate, length, sampleRate, getChannelData: (i: number) => data[i] }
    }),
  }
  const music = createMusic(clock as unknown as AudioContext)
  const levels = () => gains.slice(1).map(node => node.gain.setTargetAtTime.mock.calls.at(-1)![0])
  return { music, sources, clock, gains, splitter, levels }
}

function analyze(buffer: AudioBuffer, levels: number[]) {
  const [a, b, c] = levels.map((_, channel) => buffer.getChannelData(channel))
  const sample = (i: number) => a[i] * levels[0] + b[i] * levels[1] + c[i] * levels[2]
  let peak = 0
  let energy = 0
  for (let i = 0; i < buffer.length; i++) {
    const value = sample(i)
    peak = Math.max(peak, Math.abs(value))
    energy += value * value
  }
  return { peak, rms: Math.sqrt(energy / buffer.length), seam: Math.abs(sample(0) - sample(buffer.length - 1)) }
}

describe('Base instrumental local de entrenamiento', () => {
  it('arranca a pedido, repite play sin reiniciar y cambia la intensidad en el mismo bucle', () => {
    const { music, sources, gains, splitter, clock, levels } = setup()
    expect(sources).toHaveLength(0)
    expect(clock.createBuffer).not.toHaveBeenCalled()
    music.play('work', 1)
    const source = sources[0]
    expect(source.loop).toBe(true)
    expect(source.start).toHaveBeenCalledWith(10, 0)
    expect(source.connect).toHaveBeenCalledWith(splitter)
    expect(splitter.connect).toHaveBeenCalledTimes(3)
    const work = levels()
    for (let i = 0; i < 100; i++) {
      clock.currentTime += 0.25
      music.play('work', 1)
    }
    for (const layer of gains.slice(1)) expect(layer.gain.setTargetAtTime).toHaveBeenCalledOnce()
    music.play('rest', 1)
    const rest = levels()
    music.play('cooldown', 1)
    const cooldown = levels()
    music.play('work', 1)
    expect(levels()).toEqual(work)
    expect(new Set([work, rest, cooldown].map(values => values.join()))).toHaveLength(3)
    expect(clock.createBuffer).toHaveBeenCalledOnce()
    expect(sources).toHaveLength(1)
    expect(source.start).toHaveBeenCalledOnce()
    expect(source.stop).not.toHaveBeenCalled()
  })

  it.each([1, 0.75, 0.5] as const)('a velocidad %s genera tres mezclas sin recorte y con pulso audible en las muestras', rate => {
    const { music, sources, levels } = setup()
    music.play('work', rate)
    const buffer = sources[0].buffer!
    expect(buffer.duration).toBeCloseTo(16 / rate)
    const work = analyze(buffer, levels())
    music.play('rest', rate)
    const rest = analyze(buffer, levels())
    music.play('cooldown', rate)
    const cooldown = analyze(buffer, levels())
    for (const result of [work, rest, cooldown]) {
      expect(result.peak).toBeLessThan(1)
      expect(result.rms).toBeGreaterThan(0.015)
      expect(result.seam).toBeLessThan(0.025)
    }
    expect(work.rms).toBeGreaterThan(rest.rms)
    expect(rest.rms).toBeGreaterThan(cooldown.rms)
    const pulse = buffer.getChannelData(1)
    // El bombo del primer y tercer pulso se mantiene a intervalos de un segundo al ritmo base.
    for (let i = 0; i < 16; i++) {
      const start = Math.round(i * buffer.sampleRate / rate)
      expect(pulse.slice(start, start + 1_200).some(value => Math.abs(value) > 0.3)).toBe(true)
    }
  })

  it('al cambiar de tempo conserva la posición musical tras varias vueltas y reutiliza la síntesis', () => {
    const { music, clock, sources, gains } = setup()
    music.play('work', 1)
    let position = 0
    let rate = 1
    for (const tempo of [0.75, 0.5, 1, 0.75] as const) {
      const prior = sources.at(-1)!
      clock.currentTime += 37.81
      music.play('work', tempo)
      const next = sources.at(-1)!
      const [time, offset] = next.start.mock.calls[0]
      position = (position + (time - prior.start.mock.calls[0][0]) * rate) % 16
      expect(offset * tempo).toBeCloseTo(position)
      expect(prior.stop).toHaveBeenCalledExactlyOnceWith(time)
      prior.onended?.()
      expect(prior.disconnect).toHaveBeenCalledOnce()
      expect(gains[0].disconnect).not.toHaveBeenCalled()
      rate = tempo
    }
    expect(clock.createBuffer).toHaveBeenCalledTimes(3)
    expect(sources[0].buffer).toBe(sources[3].buffer)
    expect(gains[0].connect).toHaveBeenCalledOnce()
  })

  it('detiene una sola vez, admite volver a iniciar de inmediato y desconecta al terminar', () => {
    const { music, clock, sources, gains } = setup()
    music.stop()
    music.play('rest', 1)
    clock.currentTime += 1
    music.stop()
    music.stop()
    expect(sources[0].stop).toHaveBeenCalledOnce()
    music.play('cooldown', 1)
    expect(sources[1].start.mock.calls[0][0]).toBeGreaterThanOrEqual(sources[0].stop.mock.calls[0][0])
    sources[0].onended?.()
    expect(gains[0].disconnect).not.toHaveBeenCalled()
    music.stop()
    sources[1].onended?.()
    expect(gains[0].disconnect).toHaveBeenCalledOnce()
    expect(gains[0].connect).toHaveBeenCalledOnce()
    clock.currentTime += 1
    music.play('work', 1)
    expect(gains[0].connect).toHaveBeenCalledTimes(2)
    expect(sources[2].start).toHaveBeenCalledWith(clock.currentTime, 0)
  })

  it('acepta la reducción de openTrainingAudio y restaura el volumen elegido sin crear otra fuente', async () => {
    class Message { onstart?: () => void; onend?: () => void }
    const messages: Message[] = []
    vi.stubGlobal('SpeechSynthesisUtterance', Message)
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [{ lang: 'es-BO', localService: true }],
      speak(message: Message) {
        messages.push(message)
        message.onstart?.()
      },
    })
    const { music, gains, sources } = setup()
    const audio = await openTrainingAudio('perfil-1', 'equipo', { music })
    await audio.setVolumes({ music: 0.8, voice: 1 })
    music.play('work', 1)
    const session = startSession('perfil-1', plan, 0)
    audio.guide(stepSession(session, { type: 'tick', atMs: 3_000 }))
    expect(music.volume).toBe(0.2)
    music.play('rest', 1)
    messages[0].onend?.()
    expect(music.volume).toBe(0.8)
    expect(gains[0].gain.setTargetAtTime.mock.calls.at(-1)?.[0]).toBe(0.8)
    expect(sources).toHaveLength(1)
    music.volume = 2
    expect(music.volume).toBe(1)
    music.volume = NaN
    expect(music.volume).toBe(0)
    music.stop()
  })
})
