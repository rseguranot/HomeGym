import { describe, expect, it } from 'vitest'
import { chairExercise } from '../../src/training/plan'
import {
  planSession, playback, restoreSession, sessionSummary, startSession, stepSession, upsertSession, voiceCommand,
  type Command, type Session, type SessionEvent, type TrainingProfile,
} from '../../src/training'

const profile: TrainingProfile = {
  gender: 'Masculino', location: 'Casa', goal: 'Ganar fuerza', equipment: ['Sin equipo'],
  limitations: ['Sin ejercicios de piso', 'Sin saltos'],
}
const workout = {
  id: 'rutina-1', title: 'Piernas y estabilidad', time: '08:00', minutes: 2,
  exercises: ['Media sentadilla', 'Elevación de talones'],
}
const start = () => startSession('perfil-1', planSession(workout, profile), 0)
const tick = (session: Session, atMs: number) => stepSession(session, { type: 'tick', atMs })
const touch = (session: Session, atMs: number, command: Command, id = 't' + session.revision) =>
  stepSession(session, { type: 'command', source: 'touch', id, command, atMs }).session
function say(session: Session, atMs: number, transcript: string) {
  const command = voiceCommand(transcript)
  if (!command) throw new Error('Orden de prueba no reconocida.')
  return stepSession(session, { type: 'command', source: 'voice', id: 'v' + session.revision, command, atMs }).session
}
const saved = (session: Session): Session => JSON.parse(JSON.stringify(session))

describe('Reloj de sesión y conteo del coach', () => {
  it.each([['Masculino', 'Leo'], ['Femenino', 'Sofía']] as const)(
    'sincroniza el movimiento con el conteo de %s por %s', (gender, coach) => {
      const plan = planSession(workout, { ...profile, gender })
      const initial = startSession('perfil-2', plan, 100_000)
      const half = tick(initial, 101_500)
      expect(half.counts).toEqual([])
      expect(playback(half.session)).toMatchObject({ repProgress: 0.5, repDurationMs: 3_000 })
      const first = tick(half.session, 103_000)
      expect(first.counts).toEqual([{ atMs: 103_000, coach, blockIndex: 0, exercise: 'Media sentadilla', rep: 1 }])
      const delayed = tick(first.session, 166_000)
      expect(delayed.counts.map(count => count.rep)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 1, 2])
      expect(delayed.counts.at(-1)).toMatchObject({ coach, exercise: 'Elevación de talones', atMs: 166_000 })
      expect(playback(delayed.session)).toMatchObject({ repProgress: 0, set: { coached: 2 } })
      for (const time of [165_000, 166_000]) {
        const repeated = tick(delayed.session, time)
        expect(repeated.session).toBe(delayed.session)
        expect(repeated.counts).toEqual([])
      }
      expect(initial).toEqual(startSession('perfil-2', plan, 100_000))
    },
  )

  it('al bajar el ritmo a mitad de repetición conserva la posición y no alarga los descansos', () => {
    const slower = say(start(), 4_500, '¡Más despacio!')
    expect(playback(slower)).toMatchObject({ repProgress: 0.5, repDurationMs: 4_000, remainingMs: 34_000 })
    expect(tick(slower, 6_499).counts).toEqual([])
    expect(tick(slower, 6_500).counts).toMatchObject([{ rep: 2, atMs: 6_500 }])
    const rest = tick(slower, 38_500)
    expect(rest.counts.at(-1)).toMatchObject({ rep: 10, atMs: 38_500 })
    expect(playback(rest.session)).toMatchObject({ kind: 'rest', remainingMs: 30_000 })
    const next = tick(rest.session, 68_500).session
    expect(playback(next)).toMatchObject({ kind: 'work', repDurationMs: 4_000 })
  })

  it('produce los mismos cruces con intervalos de reloj irregulares y un solo evento tardío', () => {
    const initial = say(start(), 1_123, 'más despacio')
    let state = initial
    const counts = []
    for (let time = 1_125; time < 200_000; time += 733) {
      const result = tick(state, time)
      counts.push(...result.counts)
      state = result.session
    }
    const delayed = tick(initial, 200_000)
    expect(counts).toHaveLength(20)
    expect(counts).toEqual(delayed.counts)
    expect({ ...state, revision: 0 }).toEqual({ ...delayed.session, revision: 0 })
  })

  it('ignora texto ambiguo y rechaza tiempos que no se pueden persistir', () => {
    for (const phrase of ['no continuar', 'no confirmar', '8.5', 'hice -1', 'sí', '']) {
      expect(voiceCommand(phrase)).toBeNull()
    }
    expect(voiceCommand('Hice una repetición')).toEqual({ type: 'correct', reps: 1 })
    for (const time of [NaN, -1, 0.5, Infinity]) expect(() => tick(start(), time)).toThrow()
  })
})

describe('Control sin conexión', () => {
  it.each([['pausa', 'manual'], ['me duele', 'discomfort']])(
    'al oír %s congela todo hasta una indicación expresa', (phrase, reason) => {
      const state = say(start(), 10_500, phrase)
      expect(state.mode).toEqual({ type: 'paused', reason })
      expect(tick(state, 500_000)).toEqual({ session: state, counts: [] })
      expect(playback(state)).toMatchObject({
        exercise: 'Media sentadilla', running: false, repProgress: 0.5, set: { coached: 3 },
      })
      const resumed = say(state, 500_000, 'Continuar')
      expect(resumed.activeMs).toBe(10_500)
      expect(tick(resumed, 501_500).counts).toMatchObject([{ rep: 4, atMs: 501_500 }])
    },
  )

  it('repite la demostración en la tercera repetición sin sumar ni reanudar por sí sola', () => {
    const demo = say(start(), 9_000, 'Repetir demostración')
    expect(demo.mode.type).toBe('demo')
    expect(playback(demo)).toMatchObject({ running: false, set: { coached: 3 } })
    expect(tick(demo, 40_000)).toEqual({ session: demo, counts: [] })
    const running = touch(demo, 40_000, { type: 'resume' })
    expect(tick(running, 43_000).counts).toMatchObject([{ rep: 4 }])
    expect(tick(running, 43_000).session.activeMs).toBe(12_000)
  })

  it('al cerrar en la tercera repetición permite seguir o reiniciar solo esa serie', () => {
    const first = say(start(), 31_000, 'Hice ocho')
    const closed = stepSession(first, { type: 'close', atMs: 69_000 }).session
    expect(closed.mode).toEqual({ type: 'paused', reason: 'closed' })
    const loaded = restoreSession(saved(closed), 1_000_000)
    expect(loaded).toEqual({ ...closed, atMs: 1_000_000, revision: closed.revision + 1 })
    expect(say(loaded, 999_999, 'Continuar')).toBe(loaded)
    expect(tick(loaded, 1_001_000).counts).toEqual([])
    const resumed = say(loaded, 1_001_000, 'Continuar')
    expect(tick(resumed, 1_004_000).counts).toMatchObject([{ rep: 4 }])
    const restarted = say(loaded, 1_001_000, 'Reiniciar serie')
    expect(restarted.sets).toMatchObject([{ coached: 10, corrected: 8 }, { coached: 0 }])
    expect(tick(restarted, 1_004_000).counts).toMatchObject([{ rep: 1 }])
    expect(loaded.sets[1].coached).toBe(3)
  })

  it('se recupera sin contar el intervalo perdido aunque el sistema haya cerrado la app sin avisar', () => {
    const before = tick(start(), 9_800).session
    const restored = restoreSession(saved(before), 900_000)
    expect(restored.mode).toEqual({ type: 'paused', reason: 'closed' })
    expect(restored.activeMs).toBe(9_800)
    const resumed = say(restored, 901_000, 'Continuar')
    expect(tick(resumed, 903_200).counts).toMatchObject([{ rep: 4 }])
  })

  it('propone un cambio compatible y solo al confirmar conserva la serie y cambia lo pendiente', () => {
    const proposal = say(start(), 10_000, 'Cambiar ejercicio')
    expect(proposal.mode).toEqual({ type: 'confirm-change', alternative: 'Bisagra de cadera' })
    expect(say(proposal, 11_000, 'Continuar').mode).toBe(proposal.mode)
    const cancelled = say(proposal, 11_000, 'Cancelar')
    expect(cancelled.mode.type).toBe('paused')
    expect(playback(cancelled)?.exercise).toBe('Media sentadilla')
    const changed = say(proposal, 11_000, 'Confirmar')
    expect(changed.mode.type).toBe('paused')
    expect(changed.sets[0]).toEqual({
      target: 10, coached: 3, corrected: null, blockIndex: 0,
      movements: [{ exercise: 'Media sentadilla', fromRep: 1 }, { exercise: 'Bisagra de cadera', fromRep: 4 }],
    })
    const running = say(changed, 20_000, 'Continuar')
    expect(tick(running, 23_000).counts).toMatchObject([{ exercise: 'Bisagra de cadera', rep: 4 }])
    expect(running.plan).toEqual(start().plan)
  })

  it('permite cambiar la media sentadilla por una silla declarada sin modificar la rutina ni las repeticiones', () => {
    const withChair = { ...profile, homeObjects: ['Silla estable'] }
    const initial = startSession('perfil-1', planSession(workout, withChair), 0)
    expect(initial.plan.blocks).toEqual(start().plan.blocks)
    const proposal = say(initial, 9_000, 'Cambiar ejercicio')
    expect(proposal.mode).toEqual({ type: 'confirm-change', alternative: chairExercise })
    expect(playback(say(proposal, 10_000, 'Cancelar'))?.exercise).toBe('Media sentadilla')
    const changed = say(proposal, 10_000, 'Confirmar')
    const restored = restoreSession(saved(changed), 100_000)
    expect(playback(restored)).toMatchObject({ exercise: chairExercise, set: { coached: 3, target: 10 } })
    const running = say(restored, 101_000, 'Continuar')
    expect(tick(running, 104_000).counts).toMatchObject([{ exercise: chairExercise, rep: 4 }])
    expect(say(restored, 101_000, 'Cambiar ejercicio').mode)
      .toEqual({ type: 'confirm-change', alternative: 'Media sentadilla' })
    expect(planSession(workout, withChair, { location: 'Gimnasio' }).chairAlternative).toBeUndefined()
    expect(planSession(workout, withChair, { focus: 'piernas', equipment: ['Sin equipo'] }).chairAlternative).toBeUndefined()
  })

  it.each([0, 999])('acepta %i repeticiones y conserva esa corrección ante valores inválidos', reps => {
    const corrected = touch(start(), 31_000, { type: 'correct', reps })
    expect(corrected.sets[0].corrected).toBe(reps)
    for (const invalid of [-1, 1_000, 8.5, NaN, Infinity]) {
      const next = touch(corrected, 32_000, { type: 'correct', reps: invalid })
      expect(next.sets).toBe(corrected.sets)
    }
    expect(say(corrected, 32_000, 'Hice 1000').sets).toBe(corrected.sets)
  })

  it('corrige 10 a 8 sin reiniciar el descanso y permite ampliarlo una sola vez por orden', () => {
    const before = say(start(), 9_000, 'Hice ocho')
    expect(before.sets[0].corrected).toBeNull()
    const corrected = say(before, 35_000, 'Hice ocho repeticiones.')
    expect(corrected.sets[0]).toMatchObject({ target: 10, coached: 10, corrected: 8 })
    expect(playback(corrected)?.remainingMs).toBe(25_000)
    const event: SessionEvent = {
      type: 'command', source: 'voice', id: 'descanso-1', atMs: 36_000,
      command: voiceCommand('Descansar un poco más')!,
    }
    const extended = stepSession(corrected, event).session
    expect(playback(extended)?.remainingMs).toBe(39_000)
    expect(stepSession(extended, { ...event, atMs: 37_000 }).session).toBe(extended)
    const zero = touch(extended, 40_000, { type: 'correct', reps: 0 })
    expect(zero.sets[0].corrected).toBe(0)
    expect(playback(tick(zero, 75_000).session)).toMatchObject({ kind: 'work', remainingMs: 30_000 })
    const finished = tick(zero, 150_000).session
    expect(sessionSummary(finished)).toMatchObject({ recordedReps: 10, activeMs: 135_000 })
  })
})

describe('Cierre y reintentos', () => {
  it.each([1, 320])('acepta y guarda un comentario de %i caracteres tras quitar espacios exteriores', length => {
    const closing = tick(start(), 120_000).session
    const text = 'á'.repeat(length)
    const feedback = { feeling: '  ' + text + '\n', difficulty: 'Adecuada', shortOnTime: false } as const
    const result = touch(closing, 121_000, { type: 'feedback', feedback })
    expect(result.mode).toEqual({ type: 'finished', endedAtMs: 120_000, feedback: { ...feedback, feeling: text } })
  })

  it('mantiene el cierre pendiente si el comentario queda vacío o supera 320 caracteres y permite corregirlo', () => {
    let closing = tick(start(), 120_000).session
    for (const feeling of ['', '  \t\n ', '  ' + 'a'.repeat(321) + '  ']) {
      closing = touch(closing, 121_000, { type: 'feedback', feedback: { feeling, difficulty: 'Fácil' } })
      expect(closing.mode).toEqual({ type: 'closing', endedAtMs: 120_000 })
      expect(sessionSummary(closing)?.feedback).toBeNull()
    }
    const valid = touch(closing, 122_000, { type: 'feedback', feedback: { feeling: 'Bien', difficulty: 'Fácil' } })
    expect(valid.mode.type).toBe('finished')
  })

  it('un reintento de confirmación anterior no puede aceptar un cierre nuevo', () => {
    const before = touch(start(), 4_000, { type: 'confirm' }, 'confirmacion-vieja')
    const pending = say(before, 6_000, 'Terminar entrenamiento')
    const repeated = touch(pending, 7_000, { type: 'confirm' }, 'confirmacion-vieja')
    expect(repeated).toBe(pending)
    expect(repeated.mode.type).toBe('confirm-end')
  })

  it('conserva el resultado final, la meta y la corrección de la última serie', () => {
    const first = say(start(), 30_000, '8')
    const last = touch(first, 90_000, { type: 'correct', reps: 9 })
    expect(sessionSummary(last)).toBeNull()
    const closing = tick(last, 1_000_000).session
    expect(closing.mode.type).toBe('closing')
    expect(playback(closing)).toBeNull()
    expect(sessionSummary(closing)).toMatchObject({
      complete: true, targetReps: 20, coachedReps: 20, recordedReps: 17,
      completedSets: 2, plannedSets: 2, activeMs: 120_000, endedAtMs: 120_000, feedback: null,
    })
    const feedback = { feeling: 'Bien', difficulty: 'Fácil' } as const
    const result = touch(closing, 1_000_001, { type: 'feedback', feedback })
    expect(sessionSummary(result)).toMatchObject({ feedback, suggestion: null })
    expect(restoreSession(saved(result), 1_002_000)).toEqual(result)
    expect(say(result, 1_003_000, 'Continuar')).toBe(result)
  })

  it.each([
    ['Adecuada', true, 'shorter'], ['Muy difícil', false, 'easier'], ['Adecuada', false, null],
  ] as const)('pide confirmar, mantiene la pausa si se cancela y distingue %s con falta de tiempo %s',
    (difficulty, shortOnTime, suggestion) => {
      const pending = say(start(), 9_000, 'Terminar entrenamiento')
      expect(pending.mode.type).toBe('confirm-end')
      expect(sessionSummary(pending)).toBeNull()
      const cancelled = say(pending, 20_000, 'Cancelar')
      expect(cancelled.mode.type).toBe('paused')
      expect(tick(cancelled, 100_000).session).toBe(cancelled)
      const closing = say(pending, 20_000, 'Confirmar')
      expect(closing.mode.type).toBe('closing')
      const feedback = { feeling: 'Con ganas de seguir', difficulty, shortOnTime }
      const result = touch(closing, 21_000, { type: 'feedback', feedback })
      expect(sessionSummary(result)).toMatchObject({
        complete: false, plannedSets: 2, completedSets: 0, coachedReps: 3, recordedReps: 3,
        activeMs: 9_000, endedAtMs: 20_000, feedback, suggestion,
      })
      expect(result.plan).toEqual(start().plan)
    })

  it('dos reconexiones no duplican ni revierten el progreso de un perfil o el de otro', () => {
    const initial = start()
    const current = tick(initial, 9_000).session
    const other = startSession('perfil-2', initial.plan, 0)
    const records = upsertSession(upsertSession([other], initial), current)
    expect(records).toEqual([other, current])
    expect(upsertSession(records, saved(current))).toBe(records)
    expect(upsertSession(records, initial)).toBe(records)
    expect(records[0].sets[0].coached).toBe(0)
  })
})
