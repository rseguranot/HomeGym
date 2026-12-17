// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { alternativeFor } from '../../src/training/plan'
import {
  openTrainingAudio, planSession, playback, sessionSummary, startSession, stepSession, trainingStore,
  voiceCommand, type Command, type PendingSession, type Session, type TrainingProfile,
} from '../../src/training'
import './device'

const holds = ['Plancha de rodillas', 'Plancha frontal']
const floorReps = [
  'Abdominal corto', 'Bicicleta abdominal', 'Escalador de montaña', 'Elevación de piernas', 'Giro ruso sin peso',
]
const profile: TrainingProfile = {
  gender: 'Femenino', goal: 'Ganar fuerza', location: 'Casa',
  equipment: ['Sin equipo'], limitations: ['Sin restricciones'],
}
function plan(exercises: string[], limitations = profile.limitations) {
  const workout = { id: 'piso', title: 'Prueba de piso', time: '08:00', minutes: exercises.length, exercises }
  return planSession(workout, { ...profile, limitations })
}
const start = (...exercises: string[]) => startSession('ejemplo', plan(exercises), 0)
const tick = (session: Session, atMs: number) => stepSession(session, { type: 'tick', atMs })
const command = (session: Session, atMs: number, action: Command | string) =>
  stepSession(session, {
    type: 'command', id: 'orden-' + session.revision, atMs,
    source: typeof action === 'string' ? 'voice' : 'touch',
    command: typeof action === 'string' ? voiceCommand(action)! : action,
  }).session

describe('Catálogo de piso y límites del plan', () => {
  it.each(holds)('%s ocupa como máximo 30 segundos y tiene su propio descanso', exercise => {
    const session = start(exercise)
    expect(session.plan.blocks).toEqual([
      { kind: 'hold', exercise, durationMs: 30_000 }, { kind: 'rest', durationMs: 30_000 },
    ])
    expect(playback(session)).toMatchObject({
      kind: 'hold', exercise, remainingMs: 30_000, rate: 1, set: null, repProgress: null, repDurationMs: null,
    })
    const rest = tick(session, 30_000)
    expect(rest.counts).toEqual([])
    expect(playback(rest.session)).toMatchObject({ kind: 'rest', remainingMs: 30_000, set: null })
    const ignored = command(rest.session, 32_000, 'Hice ocho')
    expect(ignored.sets).toEqual([])
    const end = tick(ignored, 60_000)
    expect(end.counts).toEqual([])
    expect(sessionSummary(end.session)).toMatchObject({
      complete: true, plannedSets: 0, completedSets: 0, coachedReps: 0, recordedReps: 0, targetReps: 0,
    })
  })

  it('reduce el bloque si el tiempo disponible incluye calentamiento y vuelta a la calma', () => {
    const workout = {
      id: 'corta', title: 'Prueba', time: '08:00', minutes: 30,
      exercises: ['Marcha en el sitio', 'Plancha frontal', 'Vuelta a la calma'],
    }
    const adjusted = planSession(workout, profile, { minutes: 1 })
    expect(adjusted.durationMs).toBe(60_000)
    expect(adjusted.blocks.map(block => block.kind)).toEqual(['warmup', 'hold', 'rest', 'cooldown'])
    expect(adjusted.blocks.every(block => block.durationMs === 15_000)).toBe(true)
    expect(workout.minutes).toBe(30)
  })

  it('mantiene las cinco series por repeticiones separadas de las posturas en un salto del reloj', () => {
    const session = start(holds[0], ...floorReps, holds[1])
    const end = tick(session, session.plan.durationMs)
    expect(end.session.sets.map(set => set.movements[0].exercise)).toEqual(floorReps)
    expect(end.session.sets.map(set => set.blockIndex)).toEqual([2, 4, 6, 8, 10])
    expect(end.counts).toHaveLength(50)
    expect(end.counts.every(count => floorReps.includes(count.exercise))).toBe(true)
    expect(sessionSummary(end.session)).toMatchObject({ plannedSets: 5, completedSets: 5, recordedReps: 50 })
  })

  it('excluye todo el catálogo nuevo sin piso y evita crear una rutina vacía', () => {
    const excluded = ['Sin ejercicios de piso']
    const exercises = [...holds, ...floorReps]
    expect(() => plan(exercises, excluded)).toThrow(/compatibles/)
    const mixed = plan([...exercises, 'Media sentadilla'], excluded)
    expect(mixed.blocks.every(block => block.kind === 'rest' ||
      (block.kind === 'work' && block.exercise === 'Media sentadilla'))).toBe(true)
  })

  it('sin saltos sustituye el escalador dentro de su grupo y nunca cambia de pie al piso', () => {
    const restricted = plan(['Escalador de montaña', 'Plancha frontal'], ['Sin saltos'])
    expect(restricted.blocks[0]).toMatchObject({
      kind: 'work', originalExercise: 'Escalador de montaña', exercise: 'Abdominal corto',
    })
    expect(restricted.blocks[2]).toMatchObject({ kind: 'hold', exercise: 'Plancha frontal' })
    expect(alternativeFor('Giro ruso sin peso', restricted, ['Abdominal corto', 'Bicicleta abdominal']))
      .toBe('Elevación de piernas')
    expect(alternativeFor('Media sentadilla', profile, ['Bisagra de cadera', 'Elevación de talones']))
      .toBe('Bisagra de cadera')
  })

  it('limita los cambios al nivel del movimiento actual aunque la opción más sencilla ya esté en la rutina', () => {
    expect(alternativeFor('Abdominal corto', profile)).toBeUndefined()
    expect(alternativeFor('Bicicleta abdominal', profile, ['Abdominal corto'])).toBe('Abdominal corto')
    expect(alternativeFor('Elevación de piernas', profile, ['Abdominal corto', 'Bicicleta abdominal']))
      .toBe('Escalador de montaña')
  })
})

describe('Reloj, controles y registro de una postura', () => {
  it('aísla el reloj y la corrección del descanso anterior incluso con ritmo reducido', () => {
    const slow = command(start('Abdominal corto', 'Plancha frontal', 'Bicicleta abdominal'), 0, 'Más despacio')
    const corrected = command(slow, 41_000, 'Hice ocho')
    const hold = command(corrected, 75_000, 'Más despacio')
    expect(playback(hold)).toMatchObject({ kind: 'hold', rate: 1, remainingMs: 25_000, set: null })
    const rest = tick(hold, 100_000)
    expect(rest.counts).toEqual([])
    expect(playback(rest.session)).toMatchObject({ kind: 'rest', rate: 1, remainingMs: 30_000, set: null })
    const ignored = command(rest.session, 101_000, { type: 'correct', reps: 0 })
    expect(ignored.sets).toBe(corrected.sets)
    expect(ignored.sets[0].corrected).toBe(8)
    const extended = command(ignored, 102_000, 'Descansar un poco más')
    expect(playback(extended)?.remainingMs).toBe(43_000)
    const next = tick(extended, 145_000).session
    expect(playback(next)).toMatchObject({ kind: 'work', rate: 0.75, set: { coached: 0, corrected: null } })
    expect(tick(next, 149_000).counts).toMatchObject([{ exercise: 'Bicicleta abdominal', rep: 1 }])
  })

  it('una molestia pausa la plancha hasta una indicación expresa y permite un cierre parcial sin repeticiones', () => {
    const paused = command(start('Plancha de rodillas'), 7_000, 'Tengo una molestia')
    const unchanged = command(paused, 10_000, 'Cambiar ejercicio')
    expect(unchanged.mode).toEqual({ type: 'paused', reason: 'discomfort' })
    expect(tick(unchanged, 100_000).session).toBe(unchanged)
    expect(playback(unchanged)).toMatchObject({ remainingMs: 23_000, running: false, set: null })
    const pending = command(unchanged, 110_000, 'Terminar entrenamiento')
    const closing = command(pending, 111_000, 'Confirmar')
    expect(sessionSummary(closing)).toMatchObject({ complete: false, activeMs: 7_000, sets: [], recordedReps: 0 })
  })

  it('cambiar el escalador tras una molestia conserva el conteo y exige reanudar expresamente', () => {
    const paused = command(start('Escalador de montaña'), 7_000, { type: 'discomfort' })
    const change = command(paused, 8_000, 'Cambiar ejercicio')
    expect(change.mode).toEqual({ type: 'confirm-change', alternative: 'Abdominal corto' })
    const confirmed = command(change, 9_000, 'Confirmar')
    expect(confirmed.mode.type).toBe('paused')
    expect(tick(confirmed, 20_000).session).toBe(confirmed)
    const resumed = command(confirmed, 21_000, 'Continuar')
    expect(tick(resumed, 24_000).counts).toMatchObject([{ exercise: 'Abdominal corto', rep: 3 }])
    expect(resumed.plan.blocks[0]).toMatchObject({ exercise: 'Escalador de montaña' })
  })

  it('pedir un cambio en una plancha activa detiene el reloj sin reutilizar la serie previa', () => {
    const current = command(start('Abdominal corto', 'Plancha frontal'), 65_000, 'Cambiar ejercicio')
    expect(current.mode.type).toBe('paused')
    expect(current.sets).toHaveLength(1)
    const demo = command(current, 67_000, 'Repetir demostración')
    expect(demo.mode.type).toBe('demo')
    const resumed = command(demo, 95_000, 'Continuar')
    expect(playback(resumed)).toMatchObject({ kind: 'hold', exercise: 'Plancha frontal', remainingMs: 25_000 })
    expect(tick(resumed, 120_000).counts).toEqual([])
  })

  it('pedir un cambio en Abdominal corto pausa la serie y permite terminar sin subir de nivel', () => {
    const paused = command(start('Abdominal corto'), 3_000, 'Cambiar ejercicio')
    expect(paused.mode.type).toBe('paused')
    expect(playback(paused)).toMatchObject({ exercise: 'Abdominal corto', remainingMs: 27_000 })
    const closing = command(command(paused, 6_000, 'Terminar entrenamiento'), 7_000, 'Confirmar')
    expect(sessionSummary(closing)).toMatchObject({ activeMs: 3_000, recordedReps: 1 })
  })

  it('después de cambiar bicicleta por abdominal corto no vuelve a subir de nivel', () => {
    const proposal = command(start('Bicicleta abdominal'), 3_000, 'Cambiar ejercicio')
    expect(proposal.mode).toEqual({ type: 'confirm-change', alternative: 'Abdominal corto' })
    const changed = command(proposal, 4_000, 'Confirmar')
    const pause = command(changed, 5_000, 'Tengo una molestia')
    const retry = command(pause, 6_000, 'Cambiar ejercicio')
    expect(retry.mode).toEqual({ type: 'paused', reason: 'discomfort' })
    expect(playback(retry)).toMatchObject({ exercise: 'Abdominal corto', set: { coached: 1 } })
  })

  it('al reabrir sin conexión conserva la posición sin emitir conteos de voz ni crear series', async () => {
    const speak = vi.fn()
    vi.stubGlobal('speechSynthesis', { speak, getVoices: () => [{ lang: 'es-DO', localService: true }] })
    vi.stubGlobal('SpeechSynthesisUtterance', class {})
    const audio = await openTrainingAudio('ejemplo', 'local')
    const routine = plan(['Plancha frontal'])
    await trainingStore.start('ejemplo', routine, 0)
    const first = await trainingStore.step('ejemplo', routine.workoutId, { type: 'tick', atMs: 7_000 })
    expect(audio.guide(first)).toBe(false)
    const restored = await trainingStore.restore('ejemplo', routine.workoutId, 200_000)
    expect(restored?.mode).toEqual({ type: 'paused', reason: 'closed' })
    expect(playback(restored!)).toMatchObject({ kind: 'hold', remainingMs: 23_000, set: null })
    await trainingStore.step('ejemplo', routine.workoutId, {
      type: 'command', atMs: 205_000, command: { type: 'resume' }, source: 'touch', id: 'seguir',
    })
    const rest = await trainingStore.step('ejemplo', routine.workoutId, { type: 'tick', atMs: 228_000 })
    expect(playback(rest.session)).toMatchObject({ kind: 'rest', set: null })
    expect(rest.session.activeMs).toBe(30_000)
    expect(audio.guide(rest)).toBe(false)
    expect(speak).not.toHaveBeenCalled()
    expect(rest.session.sets).toEqual([])
  })

  it('reintenta un cierre mixto con la misma clave y solo la serie de repeticiones', async () => {
    const routine = plan(['Plancha frontal', 'Bicicleta abdominal'])
    const { workoutId, durationMs } = routine
    await trainingStore.start('ejemplo', routine, 0)
    await trainingStore.step('ejemplo', workoutId, { type: 'tick', atMs: durationMs })
    await trainingStore.step('ejemplo', workoutId, {
      type: 'command', id: 'cierre', atMs: durationMs, source: 'touch',
      command: { type: 'feedback', feedback: { feeling: 'Bien', difficulty: 'Adecuada' } },
    })
    const send = vi.fn(async (_item: PendingSession) => {}).mockRejectedValueOnce(new Error('Sin red'))
    expect(await trainingStore.syncFinished('ejemplo', send)).toEqual({ sent: 0, failed: 1 })
    expect(await trainingStore.syncFinished('ejemplo', send)).toEqual({ sent: 1, failed: 0 })
    expect(await trainingStore.syncFinished('ejemplo', send)).toEqual({ sent: 0, failed: 0 })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0])
    expect(send.mock.calls[1][0].session.sets).toMatchObject([{ blockIndex: 2, coached: 10 }])
  })
})
