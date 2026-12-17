// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { startSession, stepSession, type Block, type Command, type SessionPlan } from '../../src/training'
import { SessionPlayer } from '../../src/ui/SessionPlayer'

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
afterEach(cleanup)

const hold = (exercise: string): Block => ({ kind: 'hold', exercise, durationMs: 20_000 })
const work = (exercise: string): Block => ({
  kind: 'work', exercise, originalExercise: exercise, target: 10, durationMs: 30_000,
})
const rest: Block = { kind: 'rest', durationMs: 30_000 }

// El reloj avanza con eventos explícitos del motor. No se abre el micrófono ni se reproduce audio.
function play(...blocks: Block[]) {
  const durationMs = blocks.reduce((sum, block) => sum + block.durationMs, 0)
  const minutes = Math.ceil(durationMs / 60_000)
  const plan: SessionPlan = {
    workoutId: 'demo', title: 'Sesión de prueba', time: '07:00', goal: 'Ganar fuerza',
    coach: 'Leo', location: 'Casa', equipment: ['Sin equipo'], limitations: ['Sin restricciones'],
    minutes, originalMinutes: minutes, durationMs, blocks,
  }
  let session = startSession('demo', plan, 0)
  const device = {
    get session() { return session },
    volumes: { voice: 0, music: 0 }, musicIssue: null, listen: vi.fn(async () => true),
    stopListening: vi.fn(), setVolumes: vi.fn(), close: vi.fn(), command: vi.fn(),
  }
  const exit = vi.fn()
  function command(action: Command) {
    session = stepSession(session, {
      type: 'command', command: action, source: 'touch', atMs: session.atMs, id: String(session.revision),
    }).session
    view.rerender(player())
  }
  function player() {
    return <SessionPlayer session={session} command={command} exit={exit} device={device} error="" notice="" />
  }
  const view = render(player())
  return function advance(ms: number) {
    session = stepSession(session, { type: 'tick', atMs: session.atMs + ms }).session
    view.rerender(player())
  }
}

function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

function expectClock(time: string) {
  expect(screen.getByRole('timer', { name: 'Tiempo restante' })).toHaveTextContent(time)
  expect(screen.queryByRole('progressbar', { name: 'Repeticiones guiadas' })).not.toBeInTheDocument()
  expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', {
    name: /corregir|reiniciar serie|cambiar ejercicio|más despacio|omitir serie/i,
  })).not.toBeInTheDocument()
}

describe('Sesión guiada con ejercicios de piso', () => {
  it.each([
    ['Plancha de rodillas', /antebrazos y las rodillas/],
    ['Plancha frontal', /puntas de los pies/],
  ] as const)('muestra la guía de %s y conserva el tiempo al pausar por molestia', async (name, cue) => {
    const advance = play(hold(name), rest)
    expect(screen.getByRole('heading', { name })).toBeVisible()
    expect(screen.getByText('Por tiempo')).toBeVisible()
    expect(screen.getByText(cue)).toHaveTextContent('Si sientes dolor, detente.')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expectClock('00:20')
    press('Activar control por voz')
    expect(await screen.findByText(/Escucha local activada/)).not.toHaveTextContent(/más despacio/i)
    advance(7_000)
    press('Tengo una molestia')
    advance(15_000)
    expectClock('00:13')
    expect(screen.getByText(/Pausa por molestia/)).toBeVisible()
    expect(screen.getByRole('progressbar', { name: 'Tiempo transcurrido' })).toHaveValue(7_000)
    press('Reanudar')
    advance(13_000)
    expect(screen.getByRole('heading', { name: 'Descanso' })).toBeVisible()
    expectClock('00:30')
    press('Descansar 15 s más')
    expectClock('00:45')
  })

  it('solo deja corregir la serie de repeticiones en su descanso inmediato', () => {
    const advance = play(work('Abdominal corto'), rest, hold('Plancha frontal'), rest, work('Bicicleta abdominal'))
    advance(30_000)
    const reps = screen.getByRole('spinbutton', { name: 'Repeticiones realizadas' })
    fireEvent.change(reps, { target: { value: '8' } })
    press('Corregir')
    expect(screen.getByText(/Registradas 8/)).toBeVisible()
    advance(30_000)
    expectClock('00:20')
    advance(20_000)
    expectClock('00:30')
    expect(screen.queryByText(/Registradas|Guiadas|Serie |Abdominal corto/)).not.toBeInTheDocument()
    expect(screen.getByText('Plancha frontal')).toBeVisible()
    expect(screen.getByText(/A continuación · Bicicleta abdominal/)).toBeVisible()
    advance(30_000)
    expect(screen.getByRole('progressbar', { name: 'Repeticiones guiadas' })).toHaveAttribute('aria-valuenow', '0')
  })

  it('permite pausar, cancelar el cierre y terminar una sesión por tiempo sin inventar series', () => {
    const advance = play(hold('Plancha de rodillas'), rest)
    advance(4_000)
    press('Pausar')
    press('Terminar entrenamiento')
    press('Cancelar')
    advance(15_000)
    expectClock('00:16')
    expect(screen.getByRole('button', { name: 'Reanudar' })).toBeEnabled()
    press('Terminar entrenamiento')
    press('Confirmar')
    expect(screen.getByRole('heading', { name: 'Tu valoración' })).toBeVisible()
    expect(screen.getByText('Tiempo activo')).toHaveTextContent('00:04')
    expect(screen.queryByText(/repeticiones|series/i)).not.toBeInTheDocument()
  })

  it.each([
    ['Abdominal corto', /hombros sin forzar el cuello/],
    ['Bicicleta abdominal', /hombro contrario/],
    ['Escalador de montaña', /manos debajo de los hombros/],
    ['Elevación de piernas', /sin arquear la espalda/],
    ['Giro ruso sin peso', /gira el torso suavemente/],
  ] as const)('mantiene el conteo y la guía textual de %s', (name, cue) => {
    play(work(name), rest)
    expect(screen.getByRole('heading', { name })).toBeVisible()
    expect(screen.getByText(cue)).toHaveTextContent('Si sientes dolor, detente.')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Repeticiones guiadas' })).toBeVisible()
    const change = screen.queryByRole('button', { name: 'Cambiar ejercicio' })
    if (name === 'Abdominal corto') expect(change).not.toBeInTheDocument()
    else expect(change).toBeEnabled()
  })

  it('sin alternativa compatible conserva pausa y cierre', () => {
    play(work('Ejercicio anterior fuera del catálogo'), rest)
    expect(screen.queryByRole('button', { name: 'Cambiar ejercicio' })).not.toBeInTheDocument()
    press('Pausar')
    expect(screen.getByRole('button', { name: 'Reanudar' })).toBeEnabled()
    press('Terminar entrenamiento')
    expect(screen.getByRole('dialog', { name: '¿Terminar el entrenamiento?' })).toBeVisible()
  })
})
