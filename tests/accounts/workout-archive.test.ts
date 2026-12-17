import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as weeks from '../../server/accounts/archive'
import { readWorkouts, recordWorkout } from '../../server/accounts/workouts'
import type { Tx } from '../../server/port'
import type { Answers, Snapshot } from '../../src/contracts'
import type { AccountView } from '../../src/contracts/accounts'
import { withBreaks } from '../../src/domain/breaks'
import { generatePlan } from '../../src/domain/plan'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { workoutReport } from '../../src/integration/sync'
import { startSession, stepSession } from '../../src/training'
import { example } from '../domain/example'

const profile = { id: 'p1', name: 'Ana', email: 'ana@example.test' }
const key = 'cierre-1'
const monday = '2026-06-01'

function week(date: string, revision: number, answers: Answers) {
  const active = generatePlan(profile.id, answers, revision, new Date(date + 'T12:00:00'))
  return { profile, answers, step: 1, revision, active }
}

const saved = week(monday, 2, { ...example, focusAreas: ['Abdomen'] })
const current = week('2026-06-08', 3, { ...example, limitations: ['Sin ejercicios de piso'] })
const member = { id: profile.id, name: profile.name, role: 'member' as const, householdId: 'casa' }
const view: AccountView = {
  status: 'active', role: 'member', name: profile.name, email: profile.email,
  snapshot: current, age: example.age,
  family: { id: 'grupo', name: 'Ejemplo', households: [{ id: 'casa', name: 'Casa' }], members: [member] },
}

function transaction(): Tx {
  const rows = new Map<string, unknown>()
  return {
    async get<T>(id: string) { return structuredClone(rows.get(id)) as T | undefined },
    put: vi.fn((id: string, value: unknown) => { rows.set(id, structuredClone(value)) }),
    remove(id) { rows.delete(id) },
  }
}

const plan = prepareAccountWorkout({ ...view, snapshot: saved }, monday, { minutes: 3 })
const start = Date.parse(monday + 'T07:30:00-04:00')
const { session } = stepSession(startSession(profile.id, plan, start), {
  type: 'command', source: 'touch', id: 'fin', atMs: start + plan.durationMs,
  command: { type: 'feedback', feedback: { difficulty: 'Adecuada', feeling: 'Bien' } },
})
const report = workoutReport(profile.id, { session, idempotencyKey: key })
const paused = { ...saved, active: withBreaks(saved.active, [{ from: monday, through: monday }]) }
const archive = vi.spyOn(weeks, 'archivedWeek')
beforeEach(() => { archive.mockReset().mockResolvedValue(saved) })
afterAll(() => { archive.mockRestore() })

describe('Cierres recibidos después de avanzar de semana', () => {
  it('usa el día aceptado en el archivo aunque se haya movido la rutina conservando el identificador', async () => {
    archive.mockReset()
    const tx = transaction()
    const moved = structuredClone(saved)
    moved.active.days[1].workout = moved.active.days[0].workout
    delete moved.active.days[0].workout
    await weeks.archiveWeek(tx, moved)
    const later = { ...report, startedAtMs: report.startedAtMs + 86_400_000, endedAtMs: report.endedAtMs + 86_400_000 }
    await recordWorkout(tx, view, key, later)
    await recordWorkout(tx, view, key, later)
    expect(await readWorkouts(tx, profile.id)).toMatchObject([
      { workoutId: report.workoutId, scheduledDate: '2026-06-02', complete: true },
    ])
    const unknown = { ...later, workoutId: 'p1-2026-06-02-w' }
    await expect(recordWorkout(tx, view, 'otra-rutina', unknown)).rejects.toMatchObject({ status: 400 })
  })

  it('reconstruye el plan original, incluso en descanso, y guarda el cierre una sola vez', async () => {
    const tx = transaction()
    const before = structuredClone(view)
    archive.mockResolvedValue(paused)
    const receipt = await recordWorkout(tx, view, key, report)
    expect(archive).toHaveBeenCalledWith(tx, profile.id, report.workoutId)
    expect(receipt).toEqual({ idempotencyKey: key, workoutId: report.workoutId, revision: report.revision })
    expect(await recordWorkout(tx, view, key, structuredClone(report))).toEqual(receipt)
    expect(tx.put).toHaveBeenCalledOnce()
    expect(await readWorkouts(tx, profile.id)).toMatchObject([
      { scheduledDate: monday, workoutId: report.workoutId, complete: true, recordedReps: 10 },
    ])
    expect(await readWorkouts(tx, 'p10')).toEqual([])
    expect(view).toEqual(before)
    expect(paused.active.days[0].workout).toBeUndefined()
  })

  it('reconoce el recibo emitido cuando la semana estaba activa y rechaza conflictos', async () => {
    const tx = transaction()
    const receipt = await recordWorkout(tx, { ...view, snapshot: paused }, key, report)
    expect(archive).not.toHaveBeenCalled()
    expect(await recordWorkout(tx, view, key, report)).toEqual(receipt)
    await expect(recordWorkout(tx, view, 'otra-clave', report)).rejects.toMatchObject({ status: 409 })
    await expect(recordWorkout(tx, view, key, { ...report, revision: report.revision + 1 }))
      .rejects.toMatchObject({ status: 409 })
    expect(tx.put).toHaveBeenCalledOnce()
  })

  it('conserva el titular actual si el mismo perfil cambió de correo después de archivar', async () => {
    const tx = transaction()
    const email = 'actual@example.test'
    const linked = { ...view, email, snapshot: { ...current, profile: { ...profile, email } } }
    await recordWorkout(tx, linked, key, report)
    expect(await readWorkouts(tx, profile.id)).toMatchObject([{ profileId: profile.id, scheduledDate: monday }])
    expect(linked.snapshot.profile.email).toBe(email)
  })

  it('no toma un plan futuro como una semana anterior aunque contenga una rutina válida', async () => {
    const tx = transaction()
    const future = week('2026-06-15', 4, saved.answers)
    archive.mockResolvedValueOnce(future)
    const workoutId = future.active.days[0].workout!.id
    await expect(recordWorkout(tx, view, key, { ...report, workoutId })).rejects.toMatchObject({ status: 400 })
    expect(tx.put).not.toHaveBeenCalled()
  })

  it('no busca un segundo plan cuando falla la validación de una rutina activa', async () => {
    const tx = transaction()
    const active = { ...view, snapshot: saved }
    await expect(recordWorkout(tx, active, key, { ...report, sets: [] })).rejects.toMatchObject({ status: 400 })
    expect(archive).not.toHaveBeenCalled()
    expect(tx.put).not.toHaveBeenCalled()
  })

  it('exige el titular, la edad y la membresía vigentes incluso en las reentregas', async () => {
    const tx = transaction()
    await expect(recordWorkout(tx, view, key, { ...report, profileId: 'p10' })).rejects.toMatchObject({ status: 400 })
    expect(archive).not.toHaveBeenCalled()
    await recordWorkout(tx, view, key, report)
    const invalid: AccountView[] = [
      { ...view, status: 'inactive' }, { ...view, email: 'otra@example.test' },
      { ...view, family: undefined }, { ...view, role: 'admin' },
      { ...view, family: { ...view.family!, members: [{ ...member, id: 'p10' }] } },
      { ...view, family: { ...view.family!, households: [] } },
      { ...view, age: example.age + 1 },
      { ...view, snapshot: { ...current, active: { ...current.active, profileId: 'p10' } } },
    ]
    for (const actor of invalid) {
      await expect(recordWorkout(tx, actor, key, report)).rejects.toMatchObject({ status: 400 })
    }
    expect(tx.put).toHaveBeenCalledOnce()
  })

  it('rechaza archivos ausentes, ajenos, sin aceptar, de otra edad o con fechas incompatibles', async () => {
    const tx = transaction()
    const invalid: (Snapshot | undefined)[] = [
      undefined, { ...saved, active: undefined, draft: saved.active },
      { ...saved, profile: { ...profile, id: 'p10' } },
      { ...saved, active: { ...saved.active, profileId: 'p10' } },
      { ...saved, answers: { ...saved.answers, age: example.age + 1 } },
      { ...saved, active: { ...saved.active, monday: '2026-05-25' } },
      { ...saved, active: { ...saved.active, days: saved.active.days.slice(1) } },
      { ...saved, active: { ...saved.active, days: [...saved.active.days, saved.active.days[0]] } },
    ]
    for (const row of invalid) {
      archive.mockResolvedValueOnce(row)
      await expect(recordWorkout(tx, view, key, report)).rejects.toMatchObject({ status: 400 })
    }
    expect(tx.put).not.toHaveBeenCalled()
  })

  it('valida también el contenido del cierre tardío y no acepta una rutina indicada por el cliente', async () => {
    const tx = transaction()
    for (const patch of [
      { workoutId: 'ajena' }, { minutes: 60 }, { activeMs: 1 }, { sets: [] },
      { sets: [...report.sets, { coached: 10, corrected: null }] },
    ]) {
      await expect(recordWorkout(tx, view, key, { ...report, ...patch })).rejects.toMatchObject({ status: 400 })
    }
    expect(tx.put).not.toHaveBeenCalled()
  })
})
