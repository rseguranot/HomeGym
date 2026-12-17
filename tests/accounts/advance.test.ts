import { beforeEach, describe, expect, it, vi } from 'vitest'
import { advanceAccount } from '../../server/accounts/advance'
import { accountKey, type Account } from '../../server/accounts/model'
import { Denied, type Tx } from '../../server/port'
import type { Snapshot } from '../../src/contracts'
import type { AccountCommand } from '../../src/contracts/accounts'
import { changeBreak } from '../../src/domain/breaks'
import { generatePlan } from '../../src/domain/plan'
import { example } from '../domain/example'

const archiveWeek = vi.hoisted(() => vi.fn<(tx: Tx, state: Snapshot) => Promise<void>>())
vi.mock('../../server/accounts/archive', () => ({ archiveWeek }))

type Advance = Extract<AccountCommand, { type: 'advanceWeek' }>
const monday = '2027-01-04'

beforeEach(() => {
  archiveWeek.mockReset().mockResolvedValue(undefined)
})

function setup(age = example.age) {
  const tx = { get: async () => undefined, put: vi.fn(), remove: vi.fn() } satisfies Tx
  const profile = { id: 'ana', name: 'Ana', email: 'ana@example.test' }
  const answers = { ...example, age }
  const active = generatePlan(profile.id, answers, 4, new Date(2026, 11, 28, 12))
  const actor: Account = {
    login: 'cuenta-de-prueba', role: 'member', familyId: 'familia', status: 'active',
    snapshot: { profile, answers, active, revision: 5, step: 6 },
  }
  const cmd: Advance = {
    type: 'advanceWeek', revision: actor.snapshot.revision, monday,
    answers: { ...answers, minutes: 45, time: '18:35', days: [0, 3], diet: 'Vegana' },
    weekMinutes: 30,
  }
  return { tx, actor, cmd }
}

async function reject({ tx, actor, cmd }: ReturnType<typeof setup>, status: number, allowTeens = false) {
  const original = structuredClone(actor)
  const result = advanceAccount(tx, actor, cmd, allowTeens)
  await expect(result).rejects.toBeInstanceOf(Denied)
  await expect(result).rejects.toMatchObject({ status })
  expect(actor).toEqual(original)
  expect(archiveWeek).not.toHaveBeenCalled()
  expect(tx.put).not.toHaveBeenCalled()
  expect(tx.remove).not.toHaveBeenCalled()
}

describe('Avance de semana en la cuenta', () => {
  it('libera las protecciones de la semana archivada sin tocar las de la nueva al reintentar', async () => {
    const { tx, actor, cmd } = setup()
    const mark = () => {
      const workoutId = actor.snapshot.active!.days[0].workout!.id
      actor.startedWorkouts = [workoutId]
      actor.reservations = [{ workoutId, holder: 'dispositivo', expiresAt: 1 }]
    }
    mark()
    await advanceAccount(tx, actor, cmd, false)
    expect(actor.startedWorkouts).toBeUndefined()
    expect(actor.reservations).toBeUndefined()
    mark()
    const saved = structuredClone(actor)
    await advanceAccount(tx, actor, cmd, false)
    expect(actor).toEqual(saved)
  })

  it('espera el archivo del estado anterior y guarda el perfil habitual con una semana más corta', async () => {
    const { tx, actor, cmd } = setup()
    actor.snapshot = changeBreak(actor.snapshot, { type: 'trainingBreak', from: monday, through: monday, paused: true })
    cmd.revision = actor.snapshot.revision
    const before = structuredClone(actor.snapshot)
    let finish!: () => void
    archiveWeek.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    const saving = advanceAccount(tx, actor, cmd, false)
    expect(archiveWeek).toHaveBeenCalledWith(tx, before)
    expect(actor.snapshot).toEqual(before)
    expect(tx.put).not.toHaveBeenCalled()
    finish()
    await saving

    expect(archiveWeek).toHaveBeenCalledTimes(1)
    expect(archiveWeek.mock.calls[0][1]).toEqual(before)
    expect(actor.snapshot.answers).toEqual({ ...example, minutes: 45, time: '18:35', days: [0, 3], diet: 'Vegana' })
    expect(actor.snapshot.trainingBreaks).toEqual(before.trainingBreaks)
    expect(actor.snapshot.revision).toBe(before.revision + 1)
    const plan = actor.snapshot.active!
    expect(plan).toMatchObject({ monday, profileId: 'ana', revision: actor.snapshot.revision })
    expect(plan.days[0].pausedWorkout).toMatchObject({ minutes: 30, time: '18:35' })
    expect(plan.days[3].workout).toMatchObject({ minutes: 30, time: '18:35' })
    expect(plan.days.flatMap(day => day.meals)).toHaveLength(35)
    expect(tx.put).toHaveBeenCalledExactlyOnceWith(accountKey('ana'), actor)
    expect(actor.snapshot).not.toHaveProperty('history')

    const previous = structuredClone(actor.snapshot)
    await advanceAccount(tx, actor, {
      type: 'advanceWeek', answers: cmd.answers, monday: '2027-01-11', revision: previous.revision,
    }, false)
    expect(archiveWeek).toHaveBeenLastCalledWith(tx, previous)
    expect(actor.snapshot.active!.days[0].workout).toMatchObject({ minutes: 45, time: '18:35' })
  })

  it('no repite el archivo ni deshace un descanso cuando se pierde la respuesta', async () => {
    const { tx, actor, cmd } = setup()
    await advanceAccount(tx, actor, cmd, false)
    const saved = actor.snapshot
    await advanceAccount(tx, actor, cmd, false)
    expect(actor.snapshot).toBe(saved)
    actor.snapshot = changeBreak(saved, { type: 'trainingBreak', from: monday, through: monday, paused: true })
    const paused = actor.snapshot
    await advanceAccount(tx, actor, cmd, false)
    await advanceAccount(tx, actor, { ...cmd, revision: paused.revision }, false)
    expect(actor.snapshot).toBe(paused)
    expect(archiveWeek).toHaveBeenCalledTimes(1)
    expect(tx.put).toHaveBeenCalledTimes(1)
  })

  it('mantiene el estado si el archivo falla y permite reintentar', async () => {
    const { tx, actor, cmd } = setup()
    const before = structuredClone(actor)
    const error = new Error('Archivo no disponible')
    archiveWeek.mockRejectedValueOnce(error)
    await expect(advanceAccount(tx, actor, cmd, false)).rejects.toBe(error)
    expect(actor).toEqual(before)
    expect(tx.put).not.toHaveBeenCalled()
    await advanceAccount(tx, actor, cmd, false)
    expect(actor.snapshot.active!.monday).toBe(monday)
    expect(tx.put).toHaveBeenCalledTimes(1)
  })

  it('propaga un fallo al escribir la cuenta sin adelantar el estado en memoria', async () => {
    const { tx, actor, cmd } = setup()
    const before = structuredClone(actor)
    const error = new Error('No se pudo guardar la cuenta')
    tx.put.mockImplementationOnce(() => { throw error })
    await expect(advanceAccount(tx, actor, cmd, false)).rejects.toBe(error)
    expect(archiveWeek).toHaveBeenCalledWith(tx, before.snapshot)
    expect(actor).toEqual(before)
  })

  it('rechaza revisiones obsoletas y futuras antes de archivar', async () => {
    for (const revision of [4, 6]) {
      const input = setup()
      input.cmd.revision = revision
      await reject(input, 409)
    }
  })

  it('rechaza fechas fuera del lunes siguiente y revisiones inválidas', async () => {
    for (const changes of [
      { monday: '2026-12-21' }, { monday: '2027-01-05' }, { monday: '2027-01-11' },
      { monday: '2027-02-29' }, { revision: -1 }, { revision: 5.5 }, { revision: NaN },
    ]) {
      const input = setup()
      Object.assign(input.cmd, changes)
      await reject(input, 400)
    }
  })

  it('solo acepta la reducción inmediatamente inferior a la duración elegida', async () => {
    for (const [minutes, weekMinutes] of [[10, 5], [15, 15], [20, 30], [45, 20], [60, 44], [25, 20]]) {
      const input = setup()
      input.cmd.answers.minutes = minutes
      input.cmd.weekMinutes = weekMinutes
      await reject(input, 400)
    }
  })

  it('exige una cuenta activa con plan propio', async () => {
    for (const status of ['inactive', 'needsFamily'] as const) {
      const input = setup()
      input.actor.status = status
      await reject(input, 403)
    }
    const missing = setup()
    delete missing.actor.snapshot.active
    await reject(missing, 400)
    const foreign = setup()
    foreign.actor.snapshot.active!.profileId = 'juan'
    await reject(foreign, 400)
  })

  it('impide fijar o cambiar la edad desde el comando', async () => {
    const missing = setup()
    delete missing.actor.snapshot.answers.age
    await reject(missing, 400)
    for (const age of [16, 25]) {
      const input = setup(age)
      input.cmd.answers.age = age + 2
      await reject(input, 403, true)
    }
  })

  it('aplica el permiso de adolescentes, el rol y las reglas del cuestionario antes de guardar', async () => {
    await reject(setup(16), 403)
    for (const role of ['admin', 'owner'] as const) {
      const input = setup(16)
      input.actor.role = role
      await reject(input, 403, true)
    }
    const invalid = setup(16)
    invalid.cmd.answers.goal = 'Bajar de peso'
    await reject(invalid, 400, true)
    const { tx, actor, cmd } = setup(15)
    await advanceAccount(tx, actor, cmd, true)
    expect(actor.snapshot.answers.age).toBe(15)
    expect(actor.snapshot.active!.monday).toBe(monday)
    expect(tx.put).toHaveBeenCalledExactlyOnceWith(accountKey('ana'), actor)
  })
})
