// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../../src/contracts'
import Questionnaire from '../../src/ui/questionnaire/Questionnaire'
import { steps } from '../../src/ui/questionnaire/questions'
import { example } from '../domain/example'

const initial: Snapshot = {
  profile: { id: 'demo', name: 'Ana', email: 'demo@example.test' },
  answers: { age: 27 }, revision: 0, step: 0,
}

class Message {
  constructor(readonly text: string) {}
  onstart?: () => void
  onend?: () => void
  onerror?: () => void
}

function speaker(localService = true) {
  const speech = {
    getVoices: vi.fn(() => [{ lang: 'es-DO', localService }]),
    speak: vi.fn((message: Message) => message.onstart?.()),
    cancel: vi.fn(),
  }
  vi.stubGlobal('speechSynthesis', speech)
  vi.stubGlobal('SpeechSynthesisUtterance', Message)
  return speech
}

function mount(realAccount = false) {
  const onAction = vi.fn(async () => {})
  const onExit = vi.fn()
  const form = (snapshot: Snapshot, account = realAccount) => (
    <Questionnaire snapshot={snapshot} realAccount={account} busy={false}
      onAction={onAction} onExit={onExit} />
  )
  const view = render(form(initial))
  const show = (next: Snapshot, account?: boolean) => view.rerender(form(next, account))
  return { onAction, onExit, unmount: view.unmount, show }
}

function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Lectura opcional del cuestionario', () => {
  it.each([false, true])('lee solo el enunciado al tocar el botón y permite detenerlo (cuenta %s)', real => {
    const speech = speaker()
    const { onAction, onExit } = mount(real)
    const heading = screen.getByRole('heading')
    expect(heading).toHaveFocus()
    expect(speech.getVoices).not.toHaveBeenCalled()
    press('Escuchar pregunta')
    expect(speech.speak).toHaveBeenCalledOnce()
    expect(speech.speak.mock.calls[0][0]).toMatchObject({ text: heading.textContent, lang: 'es-DO' })
    press('Detener lectura')
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(screen.getByRole('spinbutton')).toHaveValue(27)
    expect(onAction).not.toHaveBeenCalled()
    expect(onExit).not.toHaveBeenCalled()
  })

  it('detiene la voz al avanzar y al retroceder sin iniciar una lectura automática', async () => {
    const speech = speaker()
    const { onAction, show } = mount()
    press('Escuchar pregunta')
    const lateError = speech.speak.mock.calls[0][0].onerror
    await act(async () => { press('Continuar') })
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(onAction).toHaveBeenCalledWith({ type: 'save', answers: initial.answers, step: 1 })
    show({ ...initial, step: 1, revision: 1 })
    expect(screen.getByRole('heading')).toHaveFocus()
    expect(speech.speak).toHaveBeenCalledOnce()
    press('Escuchar pregunta')
    act(() => { lateError?.() })
    expect(screen.getByRole('button', { name: 'Detener lectura' })).toBeEnabled()
    expect(speech.speak.mock.calls[1][0].text).toBe(
      screen.getByRole('heading').textContent + ' Elige una opción. Masculino, Femenino.',
    )
    await act(async () => { press('Atrás') })
    expect(speech.cancel).toHaveBeenCalledTimes(2)
    expect(onAction).toHaveBeenLastCalledWith({ type: 'save', answers: initial.answers, step: 0 })
  })

  it.each([
    { gender: 'Femenino', age: 27, coach: 'Sofía', adult: true },
    { gender: 'Masculino', age: 16, coach: 'Leo', adult: false },
  ] as const)('lee la bienvenida de $coach con las opciones disponibles', ({ gender, age, coach, adult }) => {
    const speech = speaker()
    const { show, onAction } = mount()
    show({ ...initial, answers: { age, gender }, step: 2 })
    expect(speech.speak).not.toHaveBeenCalled()
    press('Escuchar pregunta')
    const { text } = speech.speak.mock.calls[0][0]
    expect(text).toBe([
      `¡Hola! Soy ${coach}, tu coach.`,
      screen.getByRole('heading').textContent,
      'Elige una opción.',
      'Ganar fuerza, Mejorar resistencia, Ganar músculo' + (adult ? ', Bajar de peso.' : '.'),
    ].join(' '))
    expect(text).not.toContain(initial.profile.name)
    expect(text).not.toContain(String(age))
    expect(onAction).not.toHaveBeenCalled()
  })

  it('lee y conserva las variantes opcionales de motivación del formulario', async () => {
    const speech = speaker()
    const { show, onAction } = mount()
    show({ ...initial, answers: { ...example, motivation: 'Dame ánimo' }, step: steps.indexOf('extraMotivation') })
    const answer = screen.getByRole('checkbox', { name: 'Que me expliques por qué' })
    expect(screen.queryByRole('checkbox', { name: 'Que me des ánimo' })).not.toBeInTheDocument()
    press('Escuchar pregunta')
    expect(speech.speak.mock.calls[0][0].text).toContain('Que me retes, Que me expliques por qué.')
    fireEvent.click(answer)
    await act(async () => { press('Ver mi plan') })
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({
      answers: expect.objectContaining({ motivation: 'Dame ánimo', extraMotivation: ['Explícame por qué'] }),
    }))
  })

  it('cancela cuando cambia el enunciado en el mismo paso y conserva la edición en pantalla', () => {
    const speech = speaker()
    const { show, onAction } = mount()
    press('Escuchar pregunta')
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '25' } })
    expect(speech.cancel).not.toHaveBeenCalled()
    show(initial, true)
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(speech.speak).toHaveBeenCalledOnce()
    expect(screen.getByRole('spinbutton')).toHaveValue(25)
    press('Escuchar pregunta')
    expect(speech.speak.mock.calls[1][0].text).toBe('¿Cuántos años tienes?')
    expect(onAction).not.toHaveBeenCalled()
  })

  it('conserva la pregunta y la navegación si solo hay voces remotas', async () => {
    const speech = speaker(false)
    const { onAction } = mount()
    press('Escuchar pregunta')
    expect(speech.speak).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(/voz local en español/)
    expect(screen.getByRole('heading')).toBeVisible()
    await act(async () => { press('Continuar') })
    expect(onAction).toHaveBeenCalledOnce()
  })

  it('permite reintentar tras un error y restablece el botón al finalizar la lectura', () => {
    const speech = speaker()
    mount()
    press('Escuchar pregunta')
    act(() => { speech.speak.mock.calls[0][0].onerror?.() })
    expect(screen.getByRole('status')).toHaveTextContent('No se pudo leer la pregunta')
    press('Escuchar pregunta')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    act(() => { speech.speak.mock.calls[1][0].onend?.() })
    expect(screen.getByRole('button', { name: 'Escuchar pregunta' })).toBeEnabled()
    expect(speech.cancel).not.toHaveBeenCalled()
  })

  it('cancela al ocultar la página, cambiar de perfil, salir o desmontar el formulario', () => {
    const speech = speaker()
    const { show, onExit, unmount } = mount()
    press('Escuchar pregunta')
    fireEvent(window, new Event('pagehide'))
    expect(speech.cancel).toHaveBeenCalledOnce()
    press('Escuchar pregunta')
    show({ ...initial, profile: { ...initial.profile, id: 'otro-ejemplo' } })
    expect(speech.cancel).toHaveBeenCalledTimes(2)
    press('Escuchar pregunta')
    press('Salir')
    expect(onExit).toHaveBeenCalledOnce()
    expect(speech.cancel).toHaveBeenCalledTimes(3)
    press('Escuchar pregunta')
    unmount()
    expect(speech.cancel).toHaveBeenCalledTimes(4)
  })
})
