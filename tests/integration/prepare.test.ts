import { describe, expect, it } from 'vitest'
import type { Answers, Snapshot } from '../../src/contracts'
import type { AccountView, Role } from '../../src/contracts/accounts'
import { transition } from '../../src/domain/actions'
import { prepareAccountWorkout, prepareWorkout } from '../../src/integration/prepare'
import { planSession, type Today } from '../../src/training'
import { example } from '../domain/example'

const profile = { id: 'ana', name: 'Ana', email: 'ana@example.test' }
const monday = '2026-12-28'
const sunday = '2027-01-03'
const answers: Answers = {
  ...example, days: [0, 6], minutes: 30, location: 'Gimnasio',
  equipment: ['Máquinas', 'Bandas'], limitations: ['Sin saltos', 'Sin ejercicios de piso'],
}

function preview() {
  const initial: Snapshot = { profile: { ...profile }, step: 0, revision: 0, answers: {} }
  const draft = transition(initial, 0, {
    type: 'generate', answers: structuredClone(answers),
  }, new Date(2026, 11, 30, 12))
  return transition(draft, draft.revision, {
    type: 'reschedule', workoutId: draft.draft!.days[0]!.workout!.id, time: '19:35',
  })
}

function accepted() {
  const snapshot = preview()
  return transition(snapshot, snapshot.revision, { type: 'accept' })
}

function account(role: Role = 'member'): AccountView {
  return {
    status: 'active', role, email: profile.email, name: profile.name, age: answers.age, snapshot: accepted(),
    family: {
      id: 'grupo', name: 'Familia de prueba', households: [{ id: 'norte', name: 'Casa Norte' }],
      members: [{ id: profile.id, name: profile.name, role, householdId: 'norte' }],
    },
  }
}

describe('E1 · Sesión de la semana aceptada', () => {
  it('lleva la silla declarada a la sesión en casa sin editar la semana aceptada', () => {
    const snapshot = accepted()
    snapshot.answers.homeObjects = ['Silla estable']
    const prior = structuredClone(snapshot)
    expect(prepareWorkout(snapshot, profile.id, monday, { location: 'Casa' }).chairAlternative).toBe(true)
    expect(prepareWorkout(snapshot, profile.id, monday).chairAlternative).toBeUndefined()
    expect(snapshot).toEqual(prior)
  })

  it('usa el horario aceptado, conserva el identificador y encuentra el domingo del año siguiente', () => {
    const snapshot = accepted()
    const planned = snapshot.active!.days[0]!.workout!
    expect(snapshot.answers.time).toBe('07:30')
    expect(prepareWorkout(snapshot, profile.id, monday)).toEqual(planSession(planned, answers))
    expect(prepareWorkout(snapshot, profile.id, monday)).toMatchObject({
      workoutId: planned.id, time: '19:35', coach: 'Sofía', goal: answers.goal,
    })
    expect(prepareWorkout(snapshot, profile.id, sunday)).toMatchObject({
      workoutId: snapshot.active!.days[6]!.workout!.id, time: '07:30',
    })
  })

  it('no inicia desde el borrador ni permite que un borrador posterior altere el horario activo', () => {
    const pending = preview()
    expect(() => prepareWorkout(pending, profile.id, monday)).toThrow(/aceptar/)
    const snapshot = accepted()
    pending.draft!.days[0]!.workout!.time = '00:05'
    expect(prepareWorkout({ ...snapshot, draft: pending.draft! }, profile.id, monday).time).toBe('19:35')
  })

  it('exige que coincidan el perfil solicitado, el del estado y el del plan', () => {
    const snapshot = accepted()
    expect(() => prepareWorkout(snapshot, '', monday)).toThrow(/perfil/)
    expect(() => prepareWorkout(snapshot, 'juan', monday)).toThrow(/perfil/)
    snapshot.active!.profileId = 'juan'
    expect(() => prepareWorkout(snapshot, profile.id, monday)).toThrow(/perfil/)
    expect(() => prepareWorkout(snapshot, 'juan', monday)).toThrow(/perfil/)
  })

  it.each(['', '2026-12-27', '2027-01-04', '2026-12-28T10:00:00Z', '2026-12-32', '2027-1-3'])(
    'rechaza fechas inexistentes, ambiguas o fuera de la semana %j', date => {
      expect(() => prepareWorkout(accepted(), profile.id, date)).toThrow(/fecha/)
    },
  )

  it('distingue descanso, día ausente, fecha repetida e identificador duplicado', () => {
    const snapshot = accepted()
    const days = snapshot.active!.days
    expect(() => prepareWorkout(snapshot, profile.id, '2026-12-29')).toThrow(/descanso/)
    const last = days.pop()!
    expect(() => prepareWorkout(snapshot, profile.id, sunday)).toThrow(/falta/)
    days.push(last, last)
    expect(() => prepareWorkout(snapshot, profile.id, sunday)).toThrow(/repetida/)
    days.pop()
    last.workout!.id = days[0]!.workout!.id
    expect(() => prepareWorkout(snapshot, profile.id, monday)).toThrow(/repetido/)
  })

  it('recorta la sesión y sustituye solo ejercicios incompatibles sin modificar el perfil ni el resto de la semana', () => {
    const snapshot = accepted()
    snapshot.active!.days[0]!.workout!.exercises = [
      'Movilidad de hombros', 'Remo en máquina', 'Flexión en la pared', 'Saltos laterales',
      'Puente de glúteos en el piso', 'Vuelta a la calma',
    ]
    const original = structuredClone(snapshot)
    const today = { minutes: 15, location: 'Casa', equipment: ['Sin equipo'], limitations: ['Sin restricciones'] }
    const plan = prepareWorkout(snapshot, profile.id, monday, today)
    expect(plan).toMatchObject({
      minutes: 15, originalMinutes: 30, durationMs: 900_000, location: 'Casa', equipment: ['Sin equipo'],
      limitations: answers.limitations, goal: answers.goal, time: '19:35',
    })
    const exercises = plan.blocks.flatMap(block => block.kind === 'work' ? [block.exercise] : [])
    expect(exercises).toContain('Flexión en la pared')
    expect(exercises.join(' ')).not.toMatch(/máquina|saltos|piso/i)
    expect(snapshot).toEqual(original)
    expect(prepareWorkout(snapshot, profile.id, sunday)).toMatchObject({
      minutes: 30, time: '07:30', location: 'Gimnasio', equipment: answers.equipment,
    })
  })

  it.each(['gender', 'goal', 'location', 'equipment', 'limitations'] as const)(
    'rechaza la falta de %s incluso si se indican ajustes de hoy', field => {
      const snapshot = accepted()
      delete snapshot.answers[field]
      expect(() => prepareWorkout(snapshot, profile.id, monday, { location: 'Casa', equipment: ['Sin equipo'] })).toThrow()
    },
  )

  it('no permite omitir restricciones, cambiar la protección por edad ni introducir una hora inválida', () => {
    const snapshot = accepted()
    snapshot.answers.limitations = ['Sin restricciones', 'Sin saltos']
    expect(() => prepareWorkout(snapshot, profile.id, monday)).toThrow(/limitaciones/)
    snapshot.answers = { ...answers, age: 16, goal: 'Bajar de peso' }
    expect(() => prepareWorkout(snapshot, profile.id, monday)).toThrow(/18 años/)
    snapshot.answers = answers
    snapshot.active!.days[0]!.workout!.time = '24:00'
    expect(() => prepareWorkout(snapshot, profile.id, monday)).toThrow(/hora/)
  })

  it.each<Today>([{ minutes: 31 }, { minutes: 0 }, { equipment: ['Bandas', 'Sin equipo'] }])(
    'propaga la validación de E3 para %j', today => {
      expect(() => prepareWorkout(accepted(), profile.id, monday, today)).toThrow()
    },
  )
})

describe('E2 · Entrenamiento con membresía vigente', () => {
  it.each<Role>(['owner', 'admin', 'member'])('prepara la sesión personal para el rol %s', role => {
    const view = account(role)
    view.snapshot!.answers.gender = 'Masculino'
    const original = structuredClone(view)
    const today = { minutes: 12, location: 'Casa' }
    const plan = prepareAccountWorkout(view, monday, today)
    expect(plan).toEqual(prepareWorkout(view.snapshot!, profile.id, monday, today))
    expect(plan).toMatchObject({ coach: 'Leo', equipment: ['Bandas'], minutes: 12 })
    expect(view).toEqual(original)
    expect(JSON.stringify(plan)).not.toContain(view.email)
  })

  it.each(['inactive', 'invitedOnly', 'needsFamily'] as const)('rechaza el estado %s aunque quede un plan', status => {
    expect(() => prepareAccountWorkout({ ...account(), status }, monday)).toThrow(/membresía/)
  })

  it('exige grupo, perfil, hogar vigente y una membresía sin duplicados', () => {
    const view = account()
    const { family, snapshot } = view
    delete view.snapshot
    expect(() => prepareAccountWorkout(view, monday)).toThrow(/membresía/)
    view.snapshot = snapshot!
    delete view.family
    expect(() => prepareAccountWorkout(view, monday)).toThrow(/membresía/)
    view.family = family!
    const member = family!.members.pop()!
    expect(() => prepareAccountWorkout(view, monday)).toThrow(/membresía/)
    family!.members.push(member, member)
    expect(() => prepareAccountWorkout(view, monday)).toThrow(/membresía/)
    family!.members.pop()
    family!.households = []
    expect(() => prepareAccountWorkout(view, monday)).toThrow(/membresía/)
  })

  it('rechaza un plan ajeno, incluso si su titular forma parte de la misma familia', () => {
    const view = account()
    view.family!.members.push({ id: 'juan', name: 'Juan', role: 'member', householdId: 'norte' })
    view.snapshot!.active!.profileId = 'juan'
    expect(() => prepareAccountWorkout(view, monday)).toThrow(/perfil/)
    view.snapshot!.profile = { id: 'juan', name: 'Juan', email: 'juan@example.test' }
    expect(() => prepareAccountWorkout(view, monday)).toThrow(/membresía/)
  })

  it('descarta contradicciones de edad y rol y nunca prepara desde un borrador', () => {
    const view = account()
    expect(() => prepareAccountWorkout({ ...view, age: 17 }, monday)).toThrow(/membresía/)
    expect(() => prepareAccountWorkout({ ...view, role: 'owner' }, monday)).toThrow(/membresía/)
    expect(() => prepareAccountWorkout({ ...view, snapshot: preview() }, monday)).toThrow(/aceptar/)
  })
})
