// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readWeek } from '../../src/training/week-reader'

const summary = 'Esta semana completaste dos sesiones.'
const voice = (lang: string, localService = true) => ({ lang, localService })

class Message {
  constructor(readonly text: string) {}
  voice?: SpeechSynthesisVoice
  lang = ''
  onstart?: () => void
  onend?: () => void
  onerror?: () => void
}

function speaker(voices = [voice('es-DO')]) {
  const speech = {
    speaking: false, pending: false, paused: false,
    getVoices: vi.fn(() => voices),
    speak: vi.fn((message: Message) => message.onstart?.()),
    cancel: vi.fn(),
  }
  vi.stubGlobal('speechSynthesis', speech)
  vi.stubGlobal('SpeechSynthesisUtterance', Message)
  return speech
}

function read(text = summary) {
  const done = vi.fn()
  const error = vi.fn()
  const stop = readWeek(text, done, error)
  return { done, error, stop }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Lectura local del resumen semanal', () => {
  it.each(['es-DO', 'es-419', 'es_MX', 'es-US'])('prefiere la voz local %s y avisa una sola vez', lang => {
    const local = voice(lang)
    const speech = speaker([voice('en-US'), voice('es-CO', false), voice('es-ES'), local])
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('navigator', { onLine: false, userActivation: { isActive: true } })
    const { done, error, stop } = read()
    expect(speech.speak).toHaveBeenCalledOnce()
    const message = speech.speak.mock.calls[0][0]
    expect(message).toMatchObject({ text: summary, lang })
    expect(message.voice).toBe(local)
    const lateError = message.onerror
    message.onend?.()
    lateError?.()
    stop()
    expect(done).toHaveBeenCalledOnce()
    expect(error).not.toHaveBeenCalled()
    expect(speech.cancel).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['es', 'es-ES'])('admite %s local si las voces latinas solo funcionan en línea', lang => {
    const speech = speaker([voice('es-DO', false), voice(lang)])
    const { error, done } = read()
    const message = speech.speak.mock.calls[0][0]
    expect(message).toMatchObject({ voice: { lang, localService: true }, lang })
    const lateEnd = message.onend
    message.onerror?.()
    lateEnd?.()
    expect(error).toHaveBeenCalledOnce()
    expect(done).not.toHaveBeenCalled()
  })

  it.each(['sin API', 'sin constructor', 'sin voces', 'sin español local', 'sin gesto', 'sin texto',
    'fallo al consultar', 'fallo al hablar'])('ante «%s» avisa una sola vez y permite detener dos veces', reason => {
    const speech = speaker()
    if (reason === 'sin API') vi.stubGlobal('speechSynthesis', undefined)
    if (reason === 'sin constructor') vi.stubGlobal('SpeechSynthesisUtterance', undefined)
    if (reason === 'sin voces') speech.getVoices.mockReturnValue([])
    if (reason === 'sin español local') speech.getVoices.mockReturnValue([voice('es-DO', false), voice('fr')])
    if (reason === 'sin gesto') vi.stubGlobal('navigator', { userActivation: { isActive: false } })
    const fail = () => { throw new Error('Síntesis no disponible') }
    if (reason === 'fallo al consultar') speech.getVoices.mockImplementation(fail)
    if (reason === 'fallo al hablar') speech.speak.mockImplementation(fail)
    const { error, done, stop } = read(reason === 'sin texto' ? '   ' : summary)
    stop()
    stop()
    expect(error).toHaveBeenCalledOnce()
    expect(done).not.toHaveBeenCalled()
    expect(speech.speak).toHaveBeenCalledTimes(reason === 'fallo al hablar' ? 1 : 0)
    expect(speech.cancel).not.toHaveBeenCalled()
  })

  it.each(['speaking', 'pending', 'paused'] as const)('respeta la síntesis ajena en estado %s', state => {
    const speech = speaker()
    speech[state] = true
    const { error, stop } = read()
    stop()
    expect(error).toHaveBeenCalledOnce()
    expect(speech.speak).not.toHaveBeenCalled()
    expect(speech.cancel).not.toHaveBeenCalled()
  })

  it('detiene solo su lectura e ignora eventos tardíos incluso después de iniciar otra', () => {
    const speech = speaker()
    const first = read()
    const { onend, onerror } = speech.speak.mock.calls[0][0]
    const overlapping = read()
    expect(overlapping.error).toHaveBeenCalledOnce()
    overlapping.stop()
    expect(speech.cancel).not.toHaveBeenCalled()
    speech.cancel.mockImplementation(() => onerror?.())
    first.stop()
    const next = read()
    first.stop()
    onend?.()
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(first.error).not.toHaveBeenCalled()
    expect(first.done).not.toHaveBeenCalled()
    speech.speak.mock.calls[1][0].onend?.()
    expect(next.done).toHaveBeenCalledOnce()
  })

  it('permite cancelar antes del primer sonido y tolera una API que deja de responder', () => {
    const speech = speaker()
    speech.speak.mockImplementation(() => { speech.pending = true })
    speech.cancel.mockImplementation(() => { throw new Error('Dispositivo cerrado') })
    const { stop } = read()
    stop()
    stop()
    expect(speech.cancel).toHaveBeenCalledOnce()
  })

  it('evita vaciar una cola ajena agregada durante el resumen', () => {
    const speech = speaker()
    const { stop, done } = read()
    speech.pending = true
    stop()
    speech.speak.mock.calls[0][0].onend?.()
    expect(speech.cancel).not.toHaveBeenCalled()
    expect(done).not.toHaveBeenCalled()
  })

  it('recupera una lectura pendiente sin señal de inicio y permite un intento nuevo', () => {
    vi.useFakeTimers()
    const speech = speaker()
    speech.speak.mockImplementationOnce(() => { speech.pending = true })
    speech.cancel.mockImplementation(() => { speech.pending = false })
    const first = read()
    try {
      const lateStart = speech.speak.mock.calls[0][0].onstart
      const lateEnd = speech.speak.mock.calls[0][0].onend
      vi.advanceTimersByTime(11_999)
      expect(first.error).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(first.error).toHaveBeenCalledOnce()
      expect(speech.cancel).toHaveBeenCalledOnce()
      lateStart?.()
      lateEnd?.()
      expect(first.done).not.toHaveBeenCalled()
      const next = read()
      expect(speech.speak).toHaveBeenCalledTimes(2)
      speech.speak.mock.calls[1][0].onend?.()
      expect(next.done).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      first.stop()
    }
  })

  it('recupera el control si el motor queda inactivo sin avisar que terminó', () => {
    vi.useFakeTimers()
    const speech = speaker()
    speech.speak.mockImplementationOnce(() => { speech.speaking = true })
    const { error, done, stop } = read()
    try {
      vi.advanceTimersByTime(20_000)
      expect(done).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
      speech.speaking = false
      vi.advanceTimersByTime(1_000)
      expect(done).not.toHaveBeenCalled()
      vi.advanceTimersByTime(2_000)
      expect(done).toHaveBeenCalledOnce()
      expect(error).not.toHaveBeenCalled()
      expect(speech.cancel).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      stop()
    }
  })
})
