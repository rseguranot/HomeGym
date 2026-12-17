import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { AccountView, Identity } from '../../src/contracts/accounts'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { workoutReport } from '../../src/integration/sync'
import { startSession, stepSession } from '../../src/training'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const member = { sub: 'miembro', name: 'Luis', email: 'luis@example.test' }
const phone = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const tablet = 'bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb'
const start = Date.parse('2026-12-14T07:30:00-04:00')
const minute = 60_000
const reserved = { workoutReserved: true, weeklyFeedback: [] }

async function setup() {
  const store = memoryStore()
  async function send(identity: Identity, body: unknown, elapsedMs = 0) {
    const command = parseCommand(JSON.stringify(body))
    const access = { identity, ownerSub: owner.sub, allowTeens: false, now: start + elapsedMs }
    return store.run(tx => execute(tx, access, command))
  }
  async function activate(identity: Identity) {
    const draft = await send(identity, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: example },
    })
    return (await send(identity, {
      type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
    })).view
  }
  await send(owner, { type: 'createFamily', name: 'Caobas', household: 'Casa' })
  const invite = await send(owner, { type: 'invite', role: 'member', email: member.email })
  await send(member, { type: 'acceptInvite', token: invite.invitationToken, age: example.age })
  return { send, first: await activate(owner), second: await activate(member) }
}

function reserve(view: AccountView, device: string, day = 0) {
  const active = view.snapshot!.active!
  return { type: 'reserveWorkout', workoutId: active.days[day].workout!.id, revision: active.revision, device }
}

describe('Reserva de entrenamientos entre dispositivos', () => {
  it('concede una sola reserva cuando dos equipos intentan iniciar la misma rutina a la vez', async () => {
    const { send, first } = await setup()
    const attempts = [reserve(first, phone), reserve(first, tablet)]
    const results = await Promise.allSettled(attempts.map(command => send(owner, command)))
    expect(results.filter(row => row.status === 'fulfilled')).toMatchObject([{ value: reserved }])
    expect(results.filter(row => row.status === 'rejected')).toMatchObject([{ reason: { status: 409 } }])
    const winner = results.findIndex(row => row.status === 'fulfilled')
    await expect(send(owner, attempts[winner])).resolves.toMatchObject(reserved)
    await expect(send(owner, attempts[1 - winner])).rejects.toMatchObject({ status: 409 })
  })

  it('libera a los 120 minutos exactos y mantiene independiente la reserva del miércoles', async () => {
    const { send, first } = await setup()
    await expect(send(owner, reserve(first, phone))).resolves.toMatchObject(reserved)
    await expect(send(owner, reserve(first, tablet, 2), 30 * minute)).resolves.toMatchObject(reserved)
    await expect(send(owner, reserve(first, tablet), 120 * minute - 1)).rejects.toMatchObject({ status: 409 })
    await expect(send(owner, reserve(first, tablet), 120 * minute)).resolves.toMatchObject(reserved)
    await expect(send(owner, reserve(first, phone), 120 * minute)).rejects.toMatchObject({ status: 409 })
    await expect(send(owner, reserve(first, phone, 2), 120 * minute)).rejects.toMatchObject({ status: 409 })
  })

  it('cuenta los 120 minutos desde la renovación del mismo equipo', async () => {
    const { send, first } = await setup()
    const original = reserve(first, phone)
    const other = reserve(first, tablet)
    await send(owner, original)
    await expect(send(owner, original, 60 * minute)).resolves.toMatchObject(reserved)
    await expect(send(owner, other, 180 * minute - 1)).rejects.toMatchObject({ status: 409 })
    await expect(send(owner, other, 180 * minute)).resolves.toMatchObject(reserved)
  })

  it('aísla a los miembros y mantiene las reservas y los equipos fuera de las vistas y exportaciones', async () => {
    const { send, first, second } = await setup()
    const before = await send(owner, { type: 'export' })
    const other = await send(member, { type: 'export' })
    const result = await send(owner, reserve(first, phone))
    expect(result).toEqual({ view: first, ...reserved })
    await expect(send(member, reserve(second, tablet))).resolves.toEqual({ view: second, ...reserved })
    await expect(send(member, reserve(second, phone))).rejects.toMatchObject({ status: 409 })
    await expect(send(owner, reserve(first, tablet))).rejects.toMatchObject({ status: 409 })
    expect(await send(owner, { type: 'view' })).toEqual({ view: first })
    expect(await send(member, { type: 'view' })).toEqual({ view: second })
    expect(await send(owner, { type: 'export' })).toEqual(before)
    expect(await send(member, { type: 'export' })).toEqual(other)
  })

  it('rechaza otra revisión, una rutina ajena, un titular externo y dispositivos sin UUID v4', async () => {
    const { send, first, second } = await setup()
    const command = reserve(first, phone)
    await expect(send(owner, { ...command, revision: command.revision + 1 })).rejects.toMatchObject({ status: 409 })
    await expect(send(member, command)).rejects.toMatchObject({ status: 409 })
    for (const extra of [
      { profileId: second.snapshot!.profile.id }, { sub: member.sub }, { device: undefined },
      { device: 'equipo' }, { device: 'aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa' },
    ]) {
      await expect(send(owner, { ...command, ...extra })).rejects.toMatchObject({ status: 400 })
    }
    await expect(send(owner, reserve(first, tablet))).resolves.toMatchObject(reserved)
  })

  it('devuelve el cierre confirmado a ambos equipos sin volver a reservar la rutina', async () => {
    const { send, first, second } = await setup()
    const { profileId, monday } = first.snapshot!.active!
    const plan = prepareAccountWorkout(first, monday, { minutes: 2 })
    await send(owner, reserve(first, phone))
    const { session } = stepSession(startSession(profileId, plan, start), {
      type: 'command', source: 'touch', id: 'cierre', atMs: start + plan.durationMs,
      command: { type: 'feedback', feedback: { difficulty: 'Adecuada', feeling: 'Terminé a tiempo.' } },
    })
    const idempotencyKey = 'cierre-del-lunes'
    const report = workoutReport(profileId, { session, idempotencyKey })
    await send(owner, { type: 'recordWorkout', idempotencyKey, report }, plan.durationMs)
    const { weeklyFeedback } = await send(owner, { type: 'weeklyFeedback' }, plan.durationMs)
    expect(weeklyFeedback).toMatchObject([{ profileId, workoutId: plan.workoutId, complete: true }])
    for (const device of [tablet, phone]) {
      const result = await send(owner, reserve(first, device), plan.durationMs)
      expect(result.weeklyFeedback).toEqual(weeklyFeedback)
      expect(result).not.toHaveProperty('workoutReserved')
    }
    await expect(send(owner, reserve(first, tablet, 2), plan.durationMs))
      .resolves.toMatchObject({ workoutReserved: true, weeklyFeedback })
    await expect(send(member, reserve(second, tablet), plan.durationMs)).resolves.toMatchObject(reserved)
  })
})

describe('Descansos sobre entrenamientos reservados o cerrados', () => {
  function pause(view: AccountView, first: number, last = first) {
    const { revision, active } = view.snapshot!
    return {
      type: 'planner', revision,
      action: { type: 'trainingBreak', from: active!.days[first].date, through: active!.days[last].date, paused: true },
    }
  }

  function closeMonday(view: AccountView, partial: boolean) {
    const { profileId, monday } = view.snapshot!.active!
    const plan = prepareAccountWorkout(view, monday, { minutes: 2 })
    const atMs = start + (partial ? 40_000 : plan.durationMs)
    let session = startSession(profileId, plan, start)
    if (partial) {
      for (const type of ['finish', 'confirm'] as const) {
        session = stepSession(session, { type: 'command', source: 'touch', id: type, atMs, command: { type } }).session
      }
    }
    session = stepSession(session, {
      type: 'command', source: 'touch', id: 'valoración', atMs,
      command: { type: 'feedback', feedback: { difficulty: 'Adecuada', feeling: 'Bien' } },
    }).session
    const idempotencyKey = 'cierre-prueba'
    return { type: 'recordWorkout', idempotencyKey, report: workoutReport(profileId, { session, idempotencyKey }) }
  }

  it('rechaza el intervalo completo hasta un milisegundo antes del vencimiento y lo permite justo al vencer', async () => {
    const { send, first } = await setup()
    const interval = pause(first, 0, 4)
    await send(owner, reserve(first, phone, 2))
    const expiry = 120 * minute
    await expect(send(owner, interval, expiry - 1)).rejects.toMatchObject({ status: 409 })
    expect((await send(owner, { type: 'view' }, expiry - 1)).view.snapshot).toEqual(first.snapshot)
    const { view } = await send(owner, interval, expiry)
    expect(view.snapshot!.trainingBreaks).toEqual([{ from: interval.action.from, through: interval.action.through }])
    for (const index of [0, 2, 4]) {
      const day = view.snapshot!.active!.days[index]
      expect(day.workout).toBeUndefined()
      expect(day.pausedWorkout).toEqual(first.snapshot!.active!.days[index].workout)
    }
  })

  it('incluye el último día al revisar reservas y conserva un descanso previo si rechaza la ampliación', async () => {
    const { send, first } = await setup()
    const { view } = await send(owner, pause(first, 1))
    expect(view.snapshot!.trainingBreaks).toEqual([{ from: '2026-12-15', through: '2026-12-15' }])
    await send(owner, reserve(view, phone, 2))
    await expect(send(owner, pause(view, 0, 2))).rejects.toMatchObject({ status: 409 })
    expect((await send(owner, { type: 'view' })).view.snapshot).toEqual(view.snapshot)
  })

  it.each([
    { kind: 'parcial', partial: true }, { kind: 'completo', partial: false },
  ])('un cierre $kind mantiene el rechazo de todo el intervalo después de vencer la reserva', async ({ partial }) => {
    const { send, first } = await setup()
    await send(owner, reserve(first, phone))
    const close = closeMonday(first, partial)
    const elapsed = close.report.endedAtMs - start
    await send(owner, close, elapsed)
    const feedback = await send(owner, { type: 'weeklyFeedback' }, elapsed)
    expect(feedback.weeklyFeedback).toMatchObject([{ workoutId: close.report.workoutId, complete: !partial }])
    for (const time of [elapsed, 120 * minute + 1]) {
      await expect(send(owner, pause(first, 0, 2), time)).rejects.toMatchObject({ status: 409 })
      expect((await send(owner, { type: 'view' }, time)).view.snapshot).toEqual(first.snapshot)
      expect((await send(owner, { type: 'weeklyFeedback' }, time)).weeklyFeedback).toEqual(feedback.weeklyFeedback)
    }
  })

  it('permite descansar en otro perfil y en días sin actividad del mismo perfil', async () => {
    const { send, first, second } = await setup()
    await send(owner, reserve(first, phone, 2))
    const close = closeMonday(first, true)
    await send(owner, close, minute)
    const other = (await send(member, pause(second, 0, 2), minute)).view.snapshot!
    for (const index of [0, 2]) {
      expect(other.active!.days[index].pausedWorkout).toEqual(second.snapshot!.active!.days[index].workout)
    }
    const idle = (await send(owner, pause(first, 3, 4), minute)).view.snapshot!
    expect(idle.trainingBreaks).toEqual([{ from: '2026-12-17', through: '2026-12-18' }])
    expect(idle.active!.days[4].pausedWorkout).toEqual(first.snapshot!.active!.days[4].workout)
    for (const index of [0, 2]) expect(idle.active!.days[index]).toEqual(first.snapshot!.active!.days[index])
    await expect(send(owner, reserve(first, tablet, 2), minute)).rejects.toMatchObject({ status: 409 })
  })
})
