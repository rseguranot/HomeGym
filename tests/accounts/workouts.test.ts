import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { readWorkouts } from '../../server/accounts/workouts'
import { parseCommand } from '../../server/commands'
import { Denied } from '../../server/port'
import { memoryStore } from '../../server/store'
import type { AccountView, Identity } from '../../src/contracts/accounts'
import type { WorkoutReport } from '../../src/contracts/workout'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { workoutReport } from '../../src/integration/sync'
import { startSession, stepSession, type Command } from '../../src/training'
import { example } from '../domain/example'

const owner = { sub: 'grupo-1', name: 'Alex', email: 'alex@example.test' }
const ana = { sub: 'perfil-1', name: 'Ana', email: 'ana@example.test' }
const juan = { sub: 'grupo-2', name: 'Juan', email: 'juan@example.test' }
const guest = { sub: 'sin-perfil', name: 'Mar', email: 'mar@example.test' }
const monday = '2026-12-14'
const wednesday = '2026-12-16'
const key = '100-200-300-400'

function laboratory() {
  const store = memoryStore()
  let now = Date.parse(monday + 'T06:00:00-04:00')

  async function post(identity: Identity, body: unknown) {
    const cmd = parseCommand(JSON.stringify(body))
    const access = { identity, ownerSub: owner.sub, allowTeens: false, allowCrossAccountRecovery: true, now }
    return store.run(tx => execute(tx, access, cmd))
  }
  async function join(identity: Identity, role: 'member' | 'admin' = 'member') {
    const { invitationToken } = await post(owner, { type: 'invite', role, email: identity.email })
    return (await post(identity, { type: 'acceptInvite', token: invitationToken, age: example.age })).view
  }
  async function activate(identity: Identity, answers = example) {
    const { view } = await post(identity, {
      type: 'planner', revision: 0, timeZone: 'America/La_Paz',
      action: { type: 'generate', answers },
    })
    return (await post(identity, {
      type: 'planner', revision: view.snapshot!.revision, action: { type: 'accept' },
    })).view
  }
  const history = async (identity: Identity) => (await post(identity, { type: 'workoutHistory' })).workouts!
  const stored = (id: string) => store.run(tx => readWorkouts(tx, id))
  const reconnect = () => { now = Date.parse('2026-12-20T18:00:00-04:00') }
  return { post, join, activate, history, stored, reconnect }
}

async function twoGroups() {
  const lab = laboratory()
  await lab.post(owner, { type: 'createFamily', name: 'Robles', household: 'Norte' })
  await lab.join(ana)
  await lab.join(juan, 'admin')
  await lab.post(juan, { type: 'createFamily', name: 'Pinos', household: 'Sur' })
  const first = await lab.activate(ana)
  const second = await lab.activate(juan)
  lab.reconnect()
  return { ...lab, first, second }
}

// Cierres de dos minutos producidos por E3 con el reloj del dispositivo ficticio.
function reportFor(view: AccountView, date = monday, finishAtMs?: number, minutes = 2): WorkoutReport {
  const plan = prepareAccountWorkout(view, date, { minutes })
  const start = Date.parse(date + 'T07:30:00-04:00')
  let session = startSession(view.snapshot!.profile.id, plan, start)
  function send(command: Command, elapsed: number) {
    session = stepSession(session, {
      type: 'command', command, id: 'orden-' + session.revision, source: 'touch', atMs: start + elapsed,
    }).session
  }
  if (finishAtMs !== undefined) {
    send({ type: 'finish' }, finishAtMs)
    send({ type: 'confirm' }, finishAtMs)
  } else {
    send({ type: 'correct', reps: 0 }, 60_000)
  }
  send({
    type: 'feedback',
    feedback: { feeling: 'Comentario de ' + view.name, difficulty: 'Adecuada', shortOnTime: finishAtMs !== undefined },
  }, finishAtMs ?? plan.durationMs)
  return workoutReport(view.snapshot!.profile.id, { session, idempotencyKey: key })
}

const record = (report: WorkoutReport, idempotencyKey = key) =>
  ({ type: 'recordWorkout', idempotencyKey, report } as const)

describe('API de entrenamientos privados', () => {
  it('revisa solo los cierres del plan activo de la cuenta sin compartir notas ni detalles de series', async () => {
    const { post, first, second } = await twoGroups()
    const partial = reportFor(first, wednesday, 39_000)
    await post(ana, record(partial))
    await post(juan, record(reportFor(second)))
    const command = { type: 'weeklyFeedback' }
    const { profileId, workoutId, revision, endedAtMs } = partial
    expect((await post(ana, command)).weeklyFeedback).toEqual([{
      profileId, workoutId, revision, endedAtMs, scheduledDate: wednesday, complete: false,
      activeMs: partial.activeMs, recordedReps: partial.sets.reduce((sum, set) => sum + (set.corrected ?? set.coached), 0),
      feedback: { difficulty: 'Adecuada', shortOnTime: true },
    }])
    await expect(post(juan, { ...command, profileId })).rejects.toThrow()
    await post(ana, {
      type: 'advanceWeek', revision: first.snapshot!.revision, answers: example, monday: '2026-12-21',
    })
    expect((await post(ana, command)).weeklyFeedback).toEqual([])
    await post(ana, { type: 'leave', confirm: true })
    await expect(post(ana, command)).rejects.toThrow()
  })

  it('recibe el cierre pendiente una sola vez y conserva el descanso programado después', async () => {
    const { post, history, first } = await twoGroups()
    const report = reportFor(first)
    const { view } = await post(ana, {
      type: 'planner', revision: first.snapshot!.revision,
      action: { type: 'trainingBreak', from: monday, through: monday, paused: true },
    })
    expect(() => prepareAccountWorkout(view, monday)).toThrow(/descanso/)
    await post(ana, record(report))
    const retry = await post(ana, record(report))
    expect(retry.view.snapshot).toEqual(view.snapshot)
    expect(await history(ana)).toHaveLength(1)
  })

  it('valida una sesión mixta sin aceptar repeticiones inventadas para la plancha', async () => {
    const { post, activate, history } = laboratory()
    await post(owner, { type: 'createFamily', name: 'Robles', household: 'Norte' })
    const view = await activate(owner, { ...example, focusAreas: ['Abdomen'] })
    const report = reportFor(view, monday, undefined, 3)
    expect(prepareAccountWorkout(view, monday, { minutes: 3 }).blocks.some(b => b.kind === 'hold')).toBe(true)
    expect(report.sets).toHaveLength(1)
    await expect(post(owner, record({ ...report, sets: [...report.sets, report.sets[0]!] }))).rejects.toThrow()
    await post(owner, record(report))
    expect(await history(owner)).toMatchObject([{ complete: true, coachedReps: 10, recordedReps: 0 }])
  })

  it('separa grupos con la misma clave y conserva la fecha prevista, el cierre parcial y la corrección a cero', async () => {
    const { post, history, first, second } = await twoGroups()
    expect(first.family!.id).not.toEqual(second.family!.id)
    const full = reportFor(first)
    const partial = reportFor(second, wednesday, 39_000)
    const [saved, other] = await Promise.all([post(ana, record(full)), post(juan, record(partial))])
    expect(saved.receipt).toEqual({ workoutId: full.workoutId, revision: full.revision, idempotencyKey: key })
    expect(other.receipt).toEqual({ workoutId: partial.workoutId, revision: partial.revision, idempotencyKey: key })
    expect(saved.view.snapshot).toEqual(first.snapshot)
    expect(other.view.snapshot).toEqual(second.snapshot)
    expect(await history(ana)).toEqual([{
      ...full, scheduledDate: monday, complete: true, coachedReps: 10, recordedReps: 0,
    }])
    expect(await history(juan)).toEqual([{
      ...partial, scheduledDate: wednesday, complete: false, coachedReps: 3, recordedReps: 3,
    }])
    expect(await history(owner)).toEqual([])
    expect(await post(owner, { type: 'export' })).not.toHaveProperty('exported.workouts')
    expect(JSON.stringify(await post(owner, { type: 'view' }))).not.toContain(full.feedback.feeling)
  })

  it('rechaza la suplantación del perfil o de la rutina y los filtros de historial ajenos', async () => {
    const { post, history, first, second } = await twoGroups()
    const original = reportFor(first)
    const foreign = reportFor(second)
    await post(juan, record(foreign))
    for (const report of [
      foreign, { ...original, profileId: foreign.profileId }, { ...original, workoutId: foreign.workoutId },
    ]) {
      await expect(post(ana, record(report))).rejects.toMatchObject({ status: 400 })
    }
    for (const extra of [{ profileId: foreign.profileId }, { familyId: second.family!.id }, { role: 'owner' }]) {
      await expect(post(ana, { type: 'workoutHistory', ...extra })).rejects.toMatchObject({ status: 400 })
      await expect(post(ana, { ...record(original), ...extra })).rejects.toMatchObject({ status: 400 })
    }
    expect(await history(ana)).toEqual([])
    expect(await history(juan)).toEqual([expect.objectContaining(foreign)])
  })

  it('no basta un correo conocido, una identidad sin perfil o una cuenta sin grupo', async () => {
    const { post, join, first, history } = await twoGroups()
    const report = reportFor(first)
    await post(ana, record(report))
    const manager = { sub: 'otro-admin', name: 'Luz', email: 'luz@example.test' }
    expect((await join(manager, 'admin')).status).toBe('needsFamily')
    for (const who of [guest, { ...guest, email: ana.email }, manager]) {
      await expect(history(who)).rejects.toMatchObject({ status: 403 })
      await expect(post(who, record(report))).rejects.toMatchObject({ status: 403 })
    }
    expect(await history(ana)).toHaveLength(1)
  })

  it('no acepta cierres antes de confirmar el plan de ese perfil', async () => {
    const { post, first, history } = await twoGroups()
    const { view } = await post(owner, {
      type: 'planner', revision: 0, timeZone: 'America/La_Paz', action: { type: 'generate', answers: example },
    })
    const draft = view.snapshot!.draft!
    const report = { ...reportFor(first), profileId: draft.profileId, workoutId: draft.days[0]!.workout!.id }
    await expect(post(owner, record(report))).rejects.toMatchObject({ status: 400 })
    expect(await history(owner)).toEqual([])
  })
})

describe('Reintentos y escrituras concurrentes', () => {
  it('si se pierde la respuesta después del commit, reenvía el mismo recibo sin acumular repeticiones', async () => {
    const { post, history, first } = await twoGroups()
    const report = reportFor(first)
    const command = record(report)
    const lost = post(ana, command).then(() => { throw new Error('Respuesta perdida') })
    await expect(lost).rejects.toThrow('Respuesta perdida')
    const before = await history(ana)
    expect(before).toHaveLength(1)
    const retried = await post(ana, structuredClone(command))
    expect(retried.receipt).toEqual({ workoutId: report.workoutId, revision: report.revision, idempotencyKey: key })
    expect(await history(ana)).toEqual(before)
  })

  it('dos envíos idénticos simultáneos obtienen el mismo recibo para un solo cierre', async () => {
    const { post, history, first } = await twoGroups()
    const cmd = record(reportFor(first))
    const results = await Promise.all([post(ana, cmd), post(ana, cmd)])
    expect(results[0]!.receipt).toBeDefined()
    expect(results[0]!.receipt).toEqual(results[1]!.receipt)
    expect(await history(ana)).toHaveLength(1)
  })

  it('conserva dos altas simultáneas de distintas rutinas del mismo perfil sin perder ninguna', async () => {
    const { post, history, first } = await twoGroups()
    const a = reportFor(first)
    const b = reportFor(first, wednesday, 39_000)
    await Promise.all([post(ana, record(a)), post(ana, record(b, 'segunda'))])
    const stored = await history(ana)
    expect(stored).toHaveLength(2)
    expect(stored).toEqual(expect.arrayContaining([expect.objectContaining(a), expect.objectContaining(b)]))
  })

  it('resuelve la disputa de una clave entre dos rutinas y conserva únicamente a la ganadora', async () => {
    const { post, history, first } = await twoGroups()
    const reports = [reportFor(first), reportFor(first, wednesday)]
    const results = await Promise.allSettled(reports.map(report => post(ana, record(report))))
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(item => item.status === 'rejected')).toMatchObject({ reason: { status: 409, code: undefined } })
    const winner = results.findIndex(item => item.status === 'fulfilled')
    expect(await history(ana)).toEqual([expect.objectContaining(reports[winner]!)])
  })

  it('rechaza una clave reutilizada con datos distintos y una clave nueva para una rutina cerrada', async () => {
    const { post, history, first } = await twoGroups()
    const original = reportFor(first)
    await post(ana, record(original))
    const stored = await history(ana)
    for (const cmd of [
      record({ ...original, revision: original.revision + 1 }),
      record({ ...original, sets: [{ coached: 10, corrected: 8 }] }),
      record({ ...original, feedback: { ...original.feedback, feeling: 'Otro comentario' } }),
      record(original, 'clave-nueva'),
    ]) {
      await expect(post(ana, cmd)).rejects.toMatchObject({ status: 409, code: 'workout-closure-conflict' })
    }
    await expect(post(ana, record(reportFor(first, wednesday)))).rejects.toMatchObject({ status: 409, code: undefined })
    expect(await history(ana)).toEqual(stored)
  })
})

describe('Validación del cierre de entrenamiento', () => {
  it('admite cerrar durante el calentamiento y exige la primera serie al entrar en el siguiente bloque', async () => {
    const { post, history, first } = await twoGroups()
    const warmup = reportFor(first, monday, 29_999)
    const series = reportFor(first, wednesday, 30_000)
    expect(warmup).toMatchObject({ blockIndex: 0, sets: [] })
    expect(series).toMatchObject({ blockIndex: 1, sets: [{ coached: 0, corrected: null }] })
    await post(ana, record(warmup))
    await expect(post(ana, record({ ...series, sets: [] }, 'inicio'))).rejects.toMatchObject({ status: 400 })
    await post(ana, record(series, 'inicio'))
    expect(await history(ana)).toEqual(expect.arrayContaining([warmup, series].map(report =>
      expect.objectContaining({ ...report, complete: false, recordedReps: 0, coachedReps: 0 }))))
  })

  it('descarta claves y campos inválidos, datos locales y totales reservados al servidor', async () => {
    const { post, first, history } = await twoGroups()
    const full = reportFor(first)
    const { feedback } = full
    const invalid = [
      { revision: 0 }, { startedAtMs: 1.5 }, { endedAtMs: -1 }, { activeMs: -1 },
      { blockIndex: 123 }, { minutes: 0 }, { equipment: [] }, { location: 'Otro' },
      { sets: [{ coached: 11, corrected: 0 }] }, { sets: [{ coached: 10, corrected: -1 }] },
      { sets: [{ coached: 10, corrected: 1000 }] }, { sets: Array(61).fill(full.sets[0]) },
      { feedback: { ...feedback, feeling: '   ' } }, { feedback: { ...feedback, feeling: 'a'.repeat(321) } },
      { feedback: { ...feedback, difficulty: 'Media' } }, { feedback: { ...feedback, shortOnTime: 0 } },
      { transcript: 'Prueba' }, { commandIds: ['local'] }, { complete: true }, { recordedReps: 8 },
      { coachedReps: 40 }, { scheduledDate: wednesday },
    ]
    for (const body of [
      ...['', 'con espacios', 'x'.repeat(161)].map(id => record(full, id)),
      ...invalid.map(patch => ({ ...record(full), report: { ...full, ...patch } })),
    ]) {
      expect(() => parseCommand(JSON.stringify(body))).toThrow(Denied)
      await expect(post(ana, body)).rejects.toMatchObject({ status: 400 })
    }
    const oversized = record({ ...full, feedback: { ...feedback, feeling: 'x'.repeat(16384) } })
    await expect(post(ana, oversized)).rejects.toMatchObject({ status: 413 })
    expect(await history(ana)).toEqual([])
  })

  it('rechaza informes con estructura válida pero incompatibles con el plan, el reloj o las series', async () => {
    const { post, first, history } = await twoGroups()
    const full = reportFor(first)
    const partial = reportFor(first, monday, 39_000)
    const invalid = [
      { ...full, workoutId: 'sin-rutina' }, { ...full, minutes: example.minutes + 1 },
      { ...partial, blockIndex: 0, sets: [] },
      { ...partial, blockIndex: 0, sets: [], activeMs: 30000 },
      { ...full, equipment: ['Máquinas'] }, { ...full, equipment: ['Bandas', 'Bandas'] },
      { ...full, equipment: ['Sin equipo', 'Bandas'] }, { ...full, blockIndex: full.blockIndex + 1 },
      { ...full, endedAtMs: Number.MAX_SAFE_INTEGER }, { ...full, endedAtMs: full.startedAtMs - 1 },
      { ...full, endedAtMs: full.endedAtMs - 1 },
      { ...full, activeMs: full.activeMs - 1 }, { ...full, sets: [] },
      { ...full, sets: [...full.sets, ...full.sets] }, { ...full, sets: [{ coached: 9, corrected: 10 }] },
      { ...partial, activeMs: partial.activeMs - 1 }, { ...partial, sets: [{ coached: 3, corrected: 0 }] },
      { ...partial, sets: [{ coached: 10, corrected: null }], activeMs: full.activeMs, endedAtMs: full.endedAtMs },
    ]
    for (const report of invalid) {
      const command = record(report)
      expect(parseCommand(JSON.stringify(command))).toEqual(command)
      await expect(post(ana, command), JSON.stringify(report)).rejects.toMatchObject({ status: 400 })
    }
    expect(await history(ana)).toEqual([])
    await post(ana, record(full))
    expect(await history(ana)).toEqual([expect.objectContaining(full)])
  })
})

describe('Historial y ciclo de vida de la cuenta', () => {
  it('suspende la lectura y los envíos al salir y conserva la sesión y la clave al volver por invitación', async () => {
    const { post, first, history, join } = await twoGroups()
    const saved = record(reportFor(first))
    const pending = record(reportFor(first, wednesday, 39_000), 'sin-conexion')
    const { receipt } = await post(ana, saved)
    const before = await history(ana)
    const { view } = await post(ana, { type: 'leave', confirm: true })
    expect(view.status).toBe('inactive')
    expect(view.snapshot).toBeUndefined()
    await expect(history(ana)).rejects.toMatchObject({ status: 403 })
    await expect(post(ana, saved)).rejects.toMatchObject({ status: 403 })
    await expect(post(ana, pending)).rejects.toMatchObject({ status: 403 })
    const back = await join(ana)
    expect(back.status).toBe('active')
    expect(back.snapshot).toEqual(first.snapshot)
    expect((await post(ana, saved)).receipt).toEqual(receipt)
    expect(await history(ana)).toEqual(before)
    await post(ana, pending)
    expect(await history(ana)).toHaveLength(2)
  })

  it.each(['active', 'inactive'])('exporta y borra solo lo propio con estado %s y aísla un alta posterior', async status => {
    const { post, first, second, history, join, stored, activate } = await twoGroups()
    const report = reportFor(first)
    await post(ana, record(report))
    await post(juan, record(reportFor(second, wednesday, 39_000)))
    const own = await history(ana)
    const other = await history(juan)
    if (status === 'inactive') await post(ana, { type: 'leave', confirm: true })
    const { exported } = await post(ana, { type: 'export' })
    expect(exported).toEqual({ role: 'member', status, snapshot: first.snapshot, workouts: own })
    expect(own).toHaveLength(1)
    expect(own[0]).not.toHaveProperty('idempotencyKey')
    expect(own[0]).not.toHaveProperty('key')
    expect(await stored(report.profileId)).toEqual(own)
    const removed = await post(ana, { type: 'delete', confirm: true })
    expect(removed.view.status).toBe('invitedOnly')
    expect(removed.deletedProfileId).toBe(report.profileId)
    expect(await stored(report.profileId)).toEqual([])
    await expect(history(ana)).rejects.toMatchObject({ status: 403 })
    await expect(post(ana, { type: 'export' })).rejects.toMatchObject({ status: 403 })
    await join(ana)
    const fresh = await activate(ana)
    expect(fresh.snapshot!.profile.id).not.toBe(report.profileId)
    await expect(post(ana, record(report))).rejects.toMatchObject({ status: 400 })
    expect(await history(ana)).toEqual([])
    await post(ana, record(reportFor(fresh)))
    expect(await history(ana)).toEqual([expect.objectContaining({ profileId: fresh.snapshot!.profile.id })])
    expect(await history(juan)).toEqual(other)
  })

  it('al borrar con un envío en vuelo nunca quedan sesiones huérfanas ni se restaura la cuenta', async () => {
    const { post, first, history, stored } = await twoGroups()
    const report = reportFor(first)
    const [upload, removal] = await Promise.allSettled([
      post(ana, record(report)), post(ana, { type: 'delete', confirm: true }),
    ])
    expect(removal).toMatchObject({ status: 'fulfilled', value: { deletedProfileId: report.profileId } })
    if (upload.status === 'rejected') expect(upload.reason).toMatchObject({ status: 403 })
    else expect(upload.value.receipt?.workoutId).toBe(report.workoutId)
    expect(await stored(report.profileId)).toEqual([])
    await expect(post(ana, record(report))).rejects.toMatchObject({ status: 403 })
    await expect(history(ana)).rejects.toMatchObject({ status: 403 })
  })

  it('al recuperar la cuenta transfiere el acceso al mismo historial solo después de la aprobación', async () => {
    const { post, first, history } = await twoGroups()
    const saved = record(reportFor(first))
    const { receipt } = await post(ana, saved)
    const before = await history(ana)
    await post(guest, { type: 'requestRecovery', previousEmail: ana.email })
    await expect(history(guest)).rejects.toMatchObject({ status: 403 })
    const { view } = await post(owner, { type: 'view' })
    const requestId = view.recoveries![0]!.id
    await post(owner, { type: 'approveRecovery', identityChecked: true, requestId })
    await expect(history(ana)).rejects.toMatchObject({ status: 403 })
    await expect(post(ana, saved)).rejects.toMatchObject({ status: 403 })
    expect((await post(guest, saved)).receipt).toEqual(receipt)
    expect(await history(guest)).toEqual(before)
  })
})

it('archiva una sola semana, recibe cierres tardíos en privado y separa al resto del grupo', async () => {
  const { post, first, history } = await twoGroups()
  const late = reportFor(first)
  const command = {
    type: 'advanceWeek', revision: first.snapshot!.revision, answers: example,
    monday: '2026-12-21', weekMinutes: 15,
  }
  const { view } = await post(ana, command)
  expect(view.snapshot!.active!.days[0]!.workout!.minutes).toBe(15)
  expect(view.snapshot!.answers.minutes).toBe(20)
  expect((await post(ana, command)).view.snapshot).toEqual(view.snapshot)
  await expect(post(ana, { ...command, monday: '2026-12-28' })).rejects.toThrow(/cambió/)
  await expect(post(juan, record(late))).rejects.toThrow()
  await post(ana, record(late))
  await post(ana, record(late))
  expect(await history(ana)).toMatchObject([{ scheduledDate: monday, workoutId: late.workoutId }])
  const { weeks } = await post(ana, { type: 'weekHistory' })
  expect(weeks?.[0]?.days[0]).toEqual({ date: monday, title: first.snapshot!.active!.days[0]!.workout!.title, completed: true })
  expect((await post(owner, { type: 'weekHistory' })).weeks).toEqual([])
  const members = (await post(owner, { type: 'familyBoard' })).board!.members
  expect(members.flatMap(m => m.sessions)).toEqual([])
  expect(members.find(m => m.id === late.profileId)).toMatchObject({
    count: 0, minutes: null, medals: expect.arrayContaining([expect.objectContaining({ category: 'activity' })]),
  })
  expect((await post(ana, { type: 'export' })).exported).toMatchObject({
    weeks: [{ active: first.snapshot!.active }], snapshot: view.snapshot,
  })
  expect((await post(owner, { type: 'export' })).exported).not.toHaveProperty('weeks')
  expect((await post(ana, { type: 'delete', confirm: true })).deletedProfileId).toBe(first.snapshot!.profile.id)
})
