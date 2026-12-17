// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { guides } from '../../src/training/library'
import { useNarration } from '../../src/training/narration'
import { readWeek } from '../../src/training/week-reader'
import { ExerciseLibrary } from '../../src/ui/ExerciseLibrary'

class Message {
  constructor(readonly text: string) {}
  onstart?: () => void
  onend?: () => void
  onerror?: () => void
}

function speaker() {
  const speech = {
    getVoices: vi.fn(() => [{ lang: 'es-DO', localService: true }]),
    speak: vi.fn((message: Message) => message.onstart?.()),
    cancel: vi.fn(),
  }
  vi.stubGlobal('speechSynthesis', speech)
  vi.stubGlobal('SpeechSynthesisUtterance', Message)
  return speech
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Lectura local por gesto', () => {
  it('detiene la pregunta al cambiar de texto y descarta avisos atrasados sin leer automáticamente', () => {
    const speech = speaker()
    const { result, rerender, unmount } = renderHook((text: string) => useNarration(text),
      { initialProps: '¿Dónde entrenas?' })
    expect(speech.getVoices).not.toHaveBeenCalled()
    act(result.current.toggle)
    const first = speech.speak.mock.calls[0][0]
    expect(first.text).toBe('¿Dónde entrenas?')
    const late = first.onerror
    rerender('¿Qué equipo tienes?')
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(speech.speak).toHaveBeenCalledOnce()
    expect(result.current.state).toBe('idle')
    act(result.current.toggle)
    act(() => late?.())
    expect(result.current.reading).toBe(true)
    act(() => speech.speak.mock.calls[1][0].onend?.())
    expect(result.current.state).toBe('idle')
    unmount()
    expect(speech.cancel).toHaveBeenCalledOnce()
  })

  it('respeta una lectura de resumen en curso y permite reintentar al terminar', () => {
    const speech = speaker()
    const done = vi.fn()
    const release = readWeek('Resumen de prueba', done, vi.fn())
    try {
      const { result } = renderHook(() => useNarration('Guía de prueba'))
      act(result.current.toggle)
      expect(result.current.error).toBe(true)
      act(result.current.stop)
      expect(speech.cancel).not.toHaveBeenCalled()
      speech.speak.mock.calls[0][0].onend?.()
      expect(done).toHaveBeenCalledOnce()
      act(result.current.toggle)
      expect(result.current.reading).toBe(true)
      expect(speech.speak.mock.calls[1][0].text).toBe('Guía de prueba')
    } finally {
      release()
    }
  })

  it('se detiene una sola vez al ocultar la página y no se reinicia al volver', () => {
    const speech = speaker()
    const { result } = renderHook(() => useNarration('Texto de prueba'))
    act(result.current.toggle)
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    fireEvent(document, new Event('visibilitychange'))
    fireEvent(window, new Event('pagehide'))
    hidden.mockReturnValue(false)
    fireEvent(document, new Event('visibilitychange'))
    expect(speech.speak).toHaveBeenCalledOnce()
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(result.current.state).toBe('idle')
  })
})

describe('Escuchar técnica en la biblioteca', () => {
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

  function open(name = 'Plancha de rodillas') {
    render(createElement(ExerciseLibrary, { answers: {} }))
    fireEvent.click(screen.getByRole('button', { name: 'Biblioteca de ejercicios' }))
    const summary = screen.getByText(name)
    fireEvent.click(summary)
    const card = within(summary.closest('details')!)
    const listen = () => fireEvent.click(card.getByRole('button', { name: 'Escuchar técnica' }))
    return { summary, card, listen }
  }

  it('lee solo la técnica al pulsar el botón y se detiene al cerrar la ficha', async () => {
    const speech = speaker()
    const { summary, card, listen } = open()
    expect(speech.speak).not.toHaveBeenCalled()
    listen()
    expect(speech.speak.mock.calls[0][0]).toMatchObject({
      text: guides['Plancha de rodillas'].cue, voice: { lang: 'es-DO', localService: true },
    })
    fireEvent.click(card.getByRole('button', { name: 'Detener lectura' }))
    expect(speech.cancel).toHaveBeenCalledOnce()
    listen()
    fireEvent.click(summary)
    await waitFor(() => expect(speech.cancel).toHaveBeenCalledTimes(2))
    fireEvent.click(summary)
    expect(card.getByRole('button', { name: 'Escuchar técnica' })).toBeEnabled()
    expect(speech.speak).toHaveBeenCalledTimes(2)
  })

  it.each(['cerrar el diálogo', 'filtrar la ficha'])('detiene la voz al %s', action => {
    const speech = speaker()
    const { listen } = open('Media sentadilla')
    listen()
    if (action === 'cerrar el diálogo') fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    else fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'remo' } })
    expect(screen.queryByText('Media sentadilla')).not.toBeInTheDocument()
    expect(speech.cancel).toHaveBeenCalledOnce()
  })

  it('cerrar otra ficha no interrumpe la guía que ya está hablando', async () => {
    const speech = speaker()
    const { card, listen } = open()
    listen()
    const other = screen.getByText('Media sentadilla')
    fireEvent.click(other)
    const second = within(other.closest('details')!)
    fireEvent.click(second.getByRole('button', { name: 'Escuchar técnica' }))
    expect(second.getByRole('status')).toBeVisible()
    fireEvent.click(other)
    await waitFor(() => expect(second.queryByRole('status', { hidden: true })).not.toBeInTheDocument())
    expect(speech.speak).toHaveBeenCalledOnce()
    expect(speech.cancel).not.toHaveBeenCalled()
    expect(card.getByRole('button', { name: 'Detener lectura' })).toBeEnabled()
  })

  it('mantiene el texto disponible y permite reintentar cuando solo hay voces remotas', () => {
    const speech = speaker()
    speech.getVoices.mockReturnValueOnce([{ lang: 'es-DO', localService: false }])
    const { card, listen } = open('Media sentadilla')
    listen()
    expect(speech.speak).not.toHaveBeenCalled()
    expect(card.getByRole('status')).toHaveTextContent('voz local en español')
    expect(card.getByText(/Mantén los talones apoyados/)).toBeVisible()
    listen()
    expect(card.queryByRole('status')).not.toBeInTheDocument()
    expect(speech.speak).toHaveBeenCalledOnce()
  })
})
