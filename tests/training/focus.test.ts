import { describe, expect, it } from 'vitest'
import type { Workout } from '../../src/contracts'
import { planSession, type SessionPlan, type Today, type TrainingProfile } from '../../src/training/plan'
import { example } from '../domain/example'

const workout: Workout = {
  id: 'prueba', title: 'Rutina semanal', time: '07:30', minutes: 20,
  exercises: ['Marcha en el sitio', 'Pasos laterales', 'Vuelta a la calma'],
}

function exercises(plan: SessionPlan) {
  return [...new Set(plan.blocks.flatMap(block =>
    block.kind === 'work' || block.kind === 'hold' ? [block.exercise] : []))]
}

describe('Enfoque solo para la sesión de hoy', () => {
  it.each([
    { focus: 'piernas', title: 'Enfoque en piernas' },
    { focus: 'abdomen', title: 'Enfoque en abdomen' },
    { focus: 'superior', title: 'Enfoque en tren superior' },
  ] as const)('conserva la rutina original, su identidad y el tiempo al elegir $focus', ({ focus, title }) => {
    const today = { focus, minutes: 10 }
    const before = structuredClone({ workout, example, today })
    const original = planSession(workout, example)
    const plan = planSession(workout, example, today)
    expect(plan).toMatchObject({
      focus, title, workoutId: workout.id, time: workout.time, originalMinutes: 20,
      goal: example.goal, minutes: 10, durationMs: 600_000,
    })
    expect(plan.blocks[0]).toMatchObject({ kind: 'warmup', durationMs: 30_000 })
    expect(plan.blocks.at(-1)).toMatchObject({ kind: 'cooldown', durationMs: 30_000 })
    expect(plan.blocks).toHaveLength(20)
    for (let i = 1; i < plan.blocks.length - 1; i += 2) {
      expect(['work', 'hold']).toContain(plan.blocks[i].kind)
      expect(plan.blocks[i + 1]).toEqual({ kind: 'rest', durationMs: 30_000 })
    }
    expect(exercises(plan)).not.toContain('Pasos laterales')
    expect({ workout, example, today }).toEqual(before)
    expect(planSession(workout, example, { focus: undefined })).toEqual(original)
    expect(original).not.toHaveProperty('focus')
    expect(original.title).toBe(workout.title)
  })

  it('filtra el piso y las máquinas en piernas al pasar del gimnasio a la casa', () => {
    const gym = { ...example, location: 'Gimnasio', equipment: ['Máquinas'] }
    const plan = planSession(workout, gym, { focus: 'piernas' })
    expect(exercises(plan)).toContain('Prensa de piernas en máquina')
    expect(exercises(plan)).toContain('Puente de glúteos en el piso')
    const restricted = { ...gym, limitations: ['Sin ejercicios de piso', 'Sin saltos'] }
    const home = planSession(workout, restricted, { focus: 'piernas', location: 'Casa' })
    expect(home.equipment).toEqual(['Sin equipo'])
    expect(exercises(home)).toEqual(['Media sentadilla', 'Bisagra de cadera', 'Elevación de talones'])
  })

  it('selecciona movimientos de tren superior con el equipo disponible hoy', () => {
    const gym = { ...example, location: 'Gimnasio', equipment: ['Máquinas', 'Mancuernas'] }
    const focus = 'superior'
    expect(exercises(planSession(workout, gym, { focus }))).toEqual(expect.arrayContaining([
      'Remo en máquina', 'Remo con mancuernas', 'Curl de bíceps de pie con mancuernas',
    ]))
    const bands = planSession(workout, gym, { focus, location: 'Casa', equipment: ['Bandas'] })
    expect(exercises(bands)).toEqual(['Flexión en la pared', 'Remo con banda elástica', 'Movilidad de hombros'])
    const bodyweight = planSession(workout, gym, { focus, equipment: ['Sin equipo'] })
    expect(exercises(bodyweight)).toEqual(['Flexión en la pared', 'Movilidad de hombros'])
  })

  it('limita los abdominales y las planchas por nivel y conserva la restricción de saltos', () => {
    const today = { focus: 'abdomen' } as const
    const beginner = planSession(workout, example, today)
    expect(exercises(beginner)).toEqual(['Abdominal corto', 'Plancha de rodillas'])
    const legacy: TrainingProfile = { ...example, level: undefined }
    expect(planSession(workout, legacy, today)).toEqual(beginner)
    const intermediate = planSession(workout, { ...example, level: 'Intermedio' }, today)
    expect(exercises(intermediate).sort()).toEqual([
      'Abdominal corto', 'Bicicleta abdominal', 'Plancha de rodillas', 'Plancha frontal',
    ])
    const advanced = { ...example, level: 'Avanzado' }
    expect(exercises(planSession(workout, advanced, today))).toContain('Escalador de montaña')
    const restricted = planSession(workout, { ...advanced, limitations: ['Sin saltos'] }, today)
    expect(exercises(restricted)).not.toContain('Escalador de montaña')
    expect(exercises(restricted)).toEqual(expect.arrayContaining(['Giro ruso sin peso', 'Elevación de piernas']))
    for (const block of restricted.blocks) {
      if (block.kind === 'hold' || block.kind === 'work') {
        if (block.exercise.startsWith('Plancha')) {
          expect(block.kind).toBe('hold')
          expect(block).not.toHaveProperty('target')
        } else expect(block).toMatchObject({ kind: 'work', target: 10 })
      }
    }
  })

  it('mantiene el descanso ampliado y ajusta el enfoque incluso a un minuto', () => {
    const gentle = { ...workout, gentle: true as const, exercises: ['Pasos laterales'] }
    const plan = planSession(gentle, example, { focus: 'abdomen', minutes: 3 })
    expect(plan.blocks).toMatchObject([
      { kind: 'warmup' }, { kind: 'work', target: 8, durationMs: 24_000 },
      { kind: 'rest', durationMs: 36_000 }, { kind: 'hold', durationMs: 24_000 },
      { kind: 'rest', durationMs: 36_000 }, { kind: 'cooldown' },
    ])
    const short = planSession(gentle, example, { focus: 'piernas', minutes: 1 })
    expect(short.durationMs).toBe(60_000)
    expect(short.blocks.map(block => block.durationMs)).toEqual([15_000, 12_000, 18_000, 15_000])
  })

  it('rechaza enfoques incompatibles, datos desconocidos y equipo contradictorio', () => {
    const standing = { ...example, limitations: ['Sin ejercicios de piso'] }
    expect(() => planSession(workout, standing, { focus: 'abdomen' })).toThrow(/compatibles/)
    expect(() => planSession(workout, { ...example, level: 'Otro' }, { focus: 'abdomen' })).toThrow(/nivel/)
    for (const focus of ['ritmo', 'plancha', 'toString', '', null]) {
      expect(() => planSession(workout, example, { focus } as Today)).toThrow(/zona/)
    }
    expect(() => planSession(workout, example, {
      focus: 'superior', equipment: ['Sin equipo', 'Bandas'],
    })).toThrow(/equipo/)
  })
})
