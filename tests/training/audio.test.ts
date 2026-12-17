// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { openTrainingAudio, startSession, stepSession, trainingStore } from '../../src/training'
import { plan } from './device'

class TestMessage {
  constructor(readonly text: string) {}
  voice?: SpeechSynthesisVoice
  lang = ''
  volume = 0
  onstart?: () => void
  onend?: () => void
  onerror?: () => void
}

function voice(lang: string, voiceURI = lang, localService = true): SpeechSynthesisVoice {
  return { lang, name: voiceURI, voiceURI, localService, default: false }
}

function speaker(voices = [voice('es-BO')]) {
  const speech = {
    getVoices: vi.fn(() => voices),
    speak: vi.fn((message: TestMessage) => message.onstart?.()),
    cancel: vi.fn(),
  }
  vi.stubGlobal('speechSynthesis', speech)
  vi.stubGlobal('SpeechSynthesisUtterance', TestMessage)
  return speech
}

const initial = startSession('p1', plan, 0)
const first = stepSession(initial, { type: 'tick', atMs: 3_000 })
const second = stepSession(first.session, { type: 'tick', atMs: 6_000 })

describe('Guía por voz del dispositivo', () => {
  it('guía solo el progreso confirmado por IndexedDB y cancela la voz al cerrar', async () => {
    const speech = speaker()
    const music = { volume: 0 }
    const audio = await openTrainingAudio('p1', 'equipo', { music })
    await trainingStore.start('p1', plan, 0)
    const event = { type: 'tick', atMs: 3_000 } as const
    expect(audio.guide(await trainingStore.step('p1', plan.workoutId, event))).toBe(true)
    expect(audio.guide(await trainingStore.step('p1', plan.workoutId, event))).toBe(false)
    audio.guide(await trainingStore.step('p1', plan.workoutId, { type: 'close', atMs: 3_200 }))
    expect(speech.speak).toHaveBeenCalledOnce()
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(music.volume).toBe(0.5)
    expect((await trainingStore.restore('p1', plan.workoutId, 10_000))?.sets[0].coached).toBe(1)
  })

  it('pronuncia solo el conteo nuevo con una voz latina local del coach y restaura la música', async () => {
    const local = voice('es-MX', 'voz-2')
    const speech = speaker([voice('es-ES'), voice('es-US', 'remota', false), voice('es-419'), local])
    const music = { volume: 0 }
    const audio = await openTrainingAudio('p1', 'equipo', { music, voiceURI: { Sofía: 'voz-2' } })
    await audio.setVolumes({ voice: 0.75, music: 0.8 })
    expect(music.volume).toBe(0.8)
    expect(audio.guide(first)).toBe(true)
    const message = speech.speak.mock.calls[0][0]
    expect(message).toMatchObject({ text: '1', voice: local, lang: 'es-MX', volume: 0.75 })
    expect(music.volume).toBe(0.2)
    expect(audio.guide(first)).toBe(false)
    expect(speech.speak).toHaveBeenCalledOnce()
    message.onend?.()
    expect(music.volume).toBe(0.8)
  })

  it('conserva los dos ajustes por perfil y dispositivo y no persiste el volumen reducido', async () => {
    const speech = speaker()
    const music = { volume: 1 }
    const audio = await openTrainingAudio('p1', 'a', { music })
    audio.guide(first)
    await audio.setVolumes({ voice: 0.7, music: 0.6 })
    expect(music.volume).toBe(0.15)
    expect((await openTrainingAudio('p1', 'a')).volumes).toEqual({ voice: 0.7, music: 0.6 })
    expect((await openTrainingAudio('p1', 'b')).volumes).toEqual({ voice: 1, music: 0.5 })
    expect((await openTrainingAudio('p2', 'a')).volumes).toEqual({ voice: 1, music: 0.5 })
    speech.speak.mock.calls[0][0].onerror?.()
    expect(music.volume).toBe(0.6)
    audio.guide(second)
    expect(speech.speak.mock.calls[1][0].volume).toBe(0.7)
    await audio.setVolumes({ voice: 0, music: 0.6 })
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(music.volume).toBe(0.6)
    expect(audio.guide(stepSession(second.session, { type: 'tick', atMs: 9_000 }))).toBe(false)
    expect(speech.speak).toHaveBeenCalledTimes(2)
  })

  it('mantiene la preferencia válida cuando falla el guardado de uno de los ajustes', async () => {
    const audio = await openTrainingAudio('p1', 'a')
    const prior = { voice: 0.6, music: 0.3 }
    await audio.setVolumes(prior)
    for (const bad of [NaN, -1, 2, Infinity]) {
      await expect(audio.setVolumes({ voice: bad, music: 0 })).rejects.toThrow(/volúmenes/)
      await expect(audio.setVolumes({ voice: 0, music: bad })).rejects.toThrow(/volúmenes/)
    }
    expect(audio.volumes).toEqual(prior)
    expect(await trainingStore.loadVolumes('p1', 'a')).toEqual(prior)
  })

  it('no deja que un evento viejo restaure la música durante otra repetición y se detiene al pausar', async () => {
    const speech = speaker()
    const music = { volume: 0 }
    const audio = await openTrainingAudio('p1', 'a', { music })
    audio.guide(first)
    audio.guide(second)
    speech.speak.mock.calls[0][0].onend?.()
    expect(music.volume).toBe(0.125)
    const pause = stepSession(second.session, {
      type: 'command', atMs: 9_000, id: 'pausa-1', source: 'touch', command: { type: 'discomfort' },
    })
    expect(audio.guide(pause)).toBe(false)
    speech.speak.mock.calls[1][0].onstart?.()
    expect(music.volume).toBe(0.5)
    expect(audio.guide(second)).toBe(false)
    expect(speech.speak).toHaveBeenCalledTimes(2)
    expect(speech.cancel).toHaveBeenCalledTimes(2)
  })

  it('funciona sin API de síntesis y sin utilizar voces remotas o de otro idioma', async () => {
    vi.stubGlobal('speechSynthesis', undefined)
    const disabled = await openTrainingAudio('p1', 'a')
    expect(disabled.guide(first)).toBe(false)
    const speech = speaker([voice('en-US'), voice('es-ES'), voice('es-MX', 'externa', false)])
    const music = { volume: 0 }
    const audio = await openTrainingAudio('p1', 'a', { music })
    expect(audio.guide(first)).toBe(false)
    expect(speech.speak).not.toHaveBeenCalled()
    expect(music.volume).toBe(0.5)
    speech.getVoices.mockReturnValue([voice('es-419')])
    expect(audio.guide(second)).toBe(true)
    expect(speech.speak.mock.calls[0][0].text).toBe('2')
    audio.stop()
    expect(music.volume).toBe(0.5)
  })

  it('se recupera de una excepción de síntesis y de un motor que nunca emite el final', async () => {
    const speech = speaker()
    const music = { volume: 1 }
    const audio = await openTrainingAudio('p1', 'a', { music })
    vi.useFakeTimers()
    speech.speak.mockImplementationOnce(message => {
      message.onstart?.()
      throw new Error('Motor de prueba interrumpido.')
    })
    expect(audio.guide(first)).toBe(false)
    expect(music.volume).toBe(0.5)
    expect(audio.guide(second)).toBe(true)
    expect(music.volume).toBe(0.125)
    vi.advanceTimersByTime(3_000)
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(music.volume).toBe(0.5)
  })

  it('evita otra cuenta, conteos vencidos y ráfagas de voz cuando el reloj avanza varios pasos', async () => {
    const speech = speaker()
    const audio = await openTrainingAudio('p1', 'a')
    const other = startSession('p2', plan, 0)
    expect(audio.guide(stepSession(other, { type: 'tick', atMs: 3_000 }))).toBe(false)
    const late = stepSession(initial, { type: 'tick', atMs: 8_500 })
    expect(audio.guide(late)).toBe(false)
    const recent = stepSession(late.session, { type: 'tick', atMs: 15_000 })
    expect(audio.guide(recent)).toBe(true)
    expect(speech.speak).toHaveBeenCalledOnce()
    expect(speech.speak.mock.calls[0][0].text).toBe('5')
    audio.stop()
  })
})
