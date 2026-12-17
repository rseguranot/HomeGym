import { describe, expect, it } from 'vitest'
import type { Answers, Workout } from '../../src/contracts'
import { generatePlan } from '../../src/domain/plan'
import {
  planSession, playback, sessionSummary, startSession, stepSession, type Block, type Today,
} from '../../src/training'

const profile: Answers = {
  age: 25, gender: 'Femenino', goal: 'Mejorar resistencia', level: 'Intermedio',
  days: [0, 1, 2, 3, 4, 5, 6], time: '07:30', minutes: 30, location: 'Gimnasio',
  equipment: ['Máquinas', 'Bandas', 'Mancuernas'], limitations: ['Sin restricciones'],
  diet: 'Variada', allergies: ['Ninguna'], motivation: 'Dame ánimo',
}
const week = (answers: Answers) => generatePlan('ejemplo', answers, 2, new Date(2026, 11, 14))
const work = (block: Block) => block.kind === 'work'

describe('Sesión local a partir de Workout de E1', () => {
  it('recorta de 30 a 15 minutos y cambia de lugar y equipo solo para hoy', () => {
    const plan = week(profile)
    const snapshot = structuredClone({ plan, profile })
    const workout = plan.days[0].workout!
    const today = { minutes: 15, location: 'Casa', equipment: ['Sin equipo'] }
    const session = planSession(workout, profile, today)
    expect(session).toMatchObject({
      workoutId: workout.id, title: workout.title, time: workout.time, goal: profile.goal,
      originalMinutes: 30, coach: 'Sofía', ...today,
    })
    expect(session.durationMs).toBe(15 * 60_000)
    const sets = session.blocks.filter(work)
    expect(sets.flatMap(item => item.exercise).join(' ')).not.toMatch(/máquina|banda|mancuerna/i)
    for (const item of sets) {
      if (/máquina|banda|mancuerna/i.test(item.originalExercise)) {
        expect(item.exercise).not.toBe(item.originalExercise)
      } else {
        expect(item.exercise).toBe(item.originalExercise)
      }
    }
    expect({ plan, profile }).toEqual(snapshot)
    expect(planSession(plan.days[1].workout!, profile)).toMatchObject({
      minutes: 30, location: 'Gimnasio', equipment: profile.equipment,
    })
  })

  it.each([10, 15, 20, 30, 45, 60])('respeta el catálogo y el presupuesto de E1 de %i minutos', minutes => {
    for (const goal of ['Ganar fuerza', 'Mejorar resistencia']) {
      const answers = { ...profile, minutes, goal }
      for (const { workout } of week(answers).days) {
        const session = planSession(workout!, answers)
        expect(session.blocks[0].kind).toBe('warmup')
        expect(session.blocks.at(-1)?.kind).toBe('cooldown')
        const sets = session.blocks.filter(work)
        expect(sets.every(item => item.exercise === item.originalExercise)).toBe(true)
        expect(sets.slice(0, workout!.exercises.length - 2).map(item => item.exercise))
          .toEqual(workout!.exercises.slice(1, -1))
        expect(session.blocks.every((block, i) =>
          block.durationMs > 0 && (block.kind !== 'work' || session.blocks[i + 1].kind === 'rest'))).toBe(true)
        expect(session.blocks.reduce((sum, block) => sum + block.durationMs, 0)).toBe(minutes * 60_000)
      }
    }
  })

  it('mantiene las restricciones al cambiar de gimnasio a casa y conserva el equipo compatible', () => {
    const workout: Workout = {
      ...week(profile).days[0].workout!, exercises: ['Marcha en el sitio', 'Saltos laterales',
        'Puente de glúteos en el piso', 'Prensa de piernas en máquina', 'Remo con banda elástica',
        'Flexión en la pared', 'Vuelta a la calma'],
    }
    const answers = { ...profile, limitations: ['Sin saltos', 'Sin ejercicios de piso'] }
    const session = planSession(workout, answers, { location: 'Casa' })
    expect(session.equipment).toEqual(['Bandas', 'Mancuernas'])
    const exercises = session.blocks.filter(work).map(item => item.exercise)
    expect(exercises.join(' ')).not.toMatch(/saltos|piso|máquina/i)
    expect(exercises).toContain('Remo con banda elástica')
    expect(exercises).toContain('Flexión en la pared')
  })

  it('deja tiempo para corregir incluso si solo queda un minuto', () => {
    const workout = week(profile).days[0].workout!
    const session = planSession(workout, profile, { minutes: 1 })
    expect(session.blocks.map(item => item.kind)).toEqual(['warmup', 'work', 'rest', 'cooldown'])
    expect(session.blocks[1]).toMatchObject({ target: 5, durationMs: 15_000 })
    expect(session.durationMs).toBe(60_000)
  })

  it('da 36 segundos de descanso después de ocho repeticiones o una plancha de 24 segundos', () => {
    const workout: Workout = {
      ...week(profile).days[0].workout!, gentle: true,
      exercises: ['Marcha en el sitio', 'Media sentadilla', 'Plancha de rodillas', 'Vuelta a la calma'],
    }
    const plan = planSession(workout, profile, { minutes: 3 })
    expect(plan.blocks).toMatchObject([
      { kind: 'warmup', durationMs: 30_000 },
      { kind: 'work', target: 8, durationMs: 24_000 },
      { kind: 'rest', durationMs: 36_000 },
      { kind: 'hold', durationMs: 24_000 },
      { kind: 'rest', durationMs: 36_000 },
      { kind: 'cooldown', durationMs: 30_000 },
    ])
    expect(plan.durationMs).toBe(180_000)
    const result = stepSession(startSession('ejemplo', plan, 0), { type: 'tick', atMs: plan.durationMs })
    expect(result.counts).toHaveLength(8)
    expect(sessionSummary(result.session)).toMatchObject({
      complete: true, completedSets: 1, targetReps: 8, recordedReps: 8, activeMs: plan.durationMs,
    })
  })

  it.each([
    { exercise: 'Media sentadilla', kind: 'work' }, { exercise: 'Plancha frontal', kind: 'hold' },
  ])('ajusta $exercise con más descanso a un minuto exacto', ({ exercise, kind }) => {
    const workout: Workout = {
      ...week(profile).days[0].workout!, gentle: true,
      exercises: ['Marcha en el sitio', exercise, 'Vuelta a la calma'],
    }
    const plan = planSession(workout, profile, { minutes: 1 })
    expect(plan.blocks).toMatchObject([
      { kind: 'warmup', durationMs: 15_000 }, { kind, exercise, durationMs: 12_000 },
      { kind: 'rest', durationMs: 18_000 }, { kind: 'cooldown', durationMs: 15_000 },
    ])
    if (kind === 'work') expect(plan.blocks[1]).toMatchObject({ target: 4 })
    else expect(plan.blocks[1]).not.toHaveProperty('target')
    expect(plan.durationMs).toBe(60_000)
    expect(plan.originalMinutes).toBe(30)
  })

  it('recorre una sesión completa de E1 sin atribuir repeticiones al calentamiento o a la vuelta a la calma', () => {
    const workout = week(profile).days[0].workout!
    const plan = planSession(workout, profile, { minutes: 15 })
    const start = startSession('ejemplo', plan, 10_000)
    expect(playback(start)?.kind).toBe('warmup')
    const work = stepSession(start, { type: 'tick', atMs: 40_000 })
    expect(work.counts).toEqual([])
    expect(playback(work.session)?.kind).toBe('work')
    const cooldown = stepSession(work.session, { type: 'tick', atMs: 880_000 })
    expect(cooldown.counts).toHaveLength(140)
    expect(playback(cooldown.session)?.kind).toBe('cooldown')
    const end = stepSession(cooldown.session, { type: 'tick', atMs: 910_000 })
    expect(end.counts).toEqual([])
    expect(sessionSummary(end.session)).toMatchObject({
      complete: true, completedSets: 14, recordedReps: 140, activeMs: 900_000, endedAtMs: 910_000,
    })
  })

  it.each<Today>([
    { minutes: 0 }, { minutes: 5.5 }, { minutes: NaN }, { minutes: 31 },
    { location: 'Otro' }, { equipment: ['Sin equipo', 'Bandas'] }, { equipment: ['Otro'] },
  ])('rechaza un ajuste incompatible %j', today => {
    expect(() => planSession(week(profile).days[0].workout!, profile, today)).toThrow()
  })

  it('rechaza una rutina vacía o desconocida y limitaciones sin regla de compatibilidad', () => {
    const workout = week(profile).days[0].workout!
    for (const exercises of [[], ['Marcha en el sitio', 'Vuelta a la calma'], ['Sin ficha']]) {
      expect(() => planSession({ ...workout, exercises }, profile)).toThrow()
    }
    expect(() => planSession(workout, { ...profile, limitations: ['Otra'] })).toThrow()
  })
})
