import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { AccountView, Identity } from '../../src/contracts/accounts'
import type { Recovery } from '../../src/domain/recovery'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { workoutReport } from '../../src/integration/sync'
import { startSession, stepSession, type Command } from '../../src/training'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const member = { sub: 'miembro', name: 'Luis', email: 'luis@example.test' }
const monday = '2026-12-14'
const tuesday = '2026-12-15'
const midnight = Date.parse('2026-12-15T04:00:00Z')
const morning = Date.parse('2026-12-15T06:00:00-04:00')
const scheduled = Date.parse('2026-12-15T07:30:00-04:00')

async function setup() {
  const store = memoryStore()
  let now = Date.parse('2026-12-14T06:00:00-04:00')
  async function send(identity: Identity, body: unknown, at = now) {
    const cmd = parseCommand(JSON.stringify(body))
    return store.run(tx => execute(tx, { identity, ownerSub: owner.sub, allowTeens: false, now: at }, cmd))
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
  const first = await activate(owner)
  const second = await activate(member)
  now = morning
  const { revision, active } = first.snapshot!
  const options = { type: 'workoutOptions', revision }
  const proposal: Recovery = {
    type: 'recoverWorkout', workoutId: active!.days[0].workout!.id, from: monday, to: tuesday, time: '07:30',
  }
  const confirm = { type: 'reschedule', revision, proposal, confirm: true }
  return { send, first, second, options, proposal, confirm }
}

function closing(view: AccountView, partial: boolean) {
  const id = view.snapshot!.profile.id
  const plan = prepareAccountWorkout(view, monday, { minutes: 2 })
  const start = Date.parse('2026-12-14T07:30:00-04:00')
  const atMs = start + (partial ? 60_000 : plan.durationMs)
  let session = startSession(id, plan, start)
  const commands: Command[] = partial ? [{ type: 'finish' }, { type: 'confirm' }] : []
  commands.push({ type: 'feedback', feedback: { difficulty: 'Adecuada', feeling: 'A mi ritmo.' } })
  for (const command of commands) {
    session = stepSession(session, { type: 'command', id: command.type, source: 'touch', atMs, command }).session
  }
  const idempotencyKey = 'cierre-lunes'
  return { type: 'recordWorkout', idempotencyKey, report: workoutReport(id, { session, idempotencyKey }) }
}

function startWorkout(view: AccountView, index: number) {
  const active = view.snapshot!.active!
  const day = active.days[index]
  return {
    type: 'reserveWorkout', starting: true, revision: active.revision, workoutId: day.workout!.id,
    scheduledDate: day.date, device: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  }
}

describe('Recuperación de entrenamientos de la cuenta', () => {
  it('solo admite un ganador al competir inicio y cambio de fecha', async () => {
    const { send, first, confirm, proposal } = await setup()
    const reserve = { type: 'reserveWorkout', revision: first.snapshot!.active!.revision,
      workoutId: proposal.workoutId, scheduledDate: monday, device: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }
    const results = await Promise.allSettled([send(owner, confirm), send(owner, reserve)])
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(item => item.status === 'rejected')).toMatchObject([{ reason: { status: 409 } }])
  })

  it('mueve la rutina del lunes al martes una sola vez, conserva las 35 comidas y la revisión del plan', async () => {
    const { send, first, options, proposal, confirm } = await setup()
    const before = first.snapshot!
    const plan = before.active!
    const preview = await send(owner, options)
    expect(preview.recoveries).toEqual([proposal])
    expect(preview.view.snapshot).toEqual(before)
    const { view } = await send(owner, confirm)
    const saved = view.snapshot!
    const moved = saved.active!
    expect(saved.revision).toBe(before.revision + 1)
    expect(moved.revision).toBe(plan.revision)
    expect(moved.days[0].workout).toBeUndefined()
    expect(moved.days[1].workout).toEqual(plan.days[0].workout)
    expect(moved.days.slice(2)).toEqual(plan.days.slice(2))
    expect(moved.days.flatMap(day => day.meals)).toHaveLength(35)
    expect(moved.days.map(day => day.meals)).toEqual(plan.days.map(day => day.meals))
    expect((await send(owner, { ...options, revision: saved.revision })).recoveries).toEqual([])
    expect((await send(owner, confirm, scheduled + 1)).view.snapshot).toEqual(saved)
    expect((await send(owner, { type: 'view' }, scheduled + 1)).view.snapshot).toEqual(saved)
  })

  it('usa la medianoche de Santo Domingo y descarta la propuesta al llegar la hora de inicio', async () => {
    const { send, first, options, proposal, confirm } = await setup()
    expect((await send(owner, options, midnight - 1)).recoveries).toEqual([])
    await expect(send(owner, confirm, midnight - 1)).rejects.toMatchObject({ status: 409 })
    expect((await send(owner, options, midnight)).recoveries).toEqual([proposal])
    expect((await send(owner, options, scheduled - 1)).recoveries).toEqual([proposal])
    await expect(send(owner, confirm, scheduled)).rejects.toMatchObject({ status: 409 })
    expect((await send(owner, options, scheduled)).recoveries).toEqual([{ ...proposal, to: '2026-12-17' }])
    expect((await send(owner, { type: 'view' }, scheduled)).view.snapshot).toEqual(first.snapshot)
  })

  it('bloquea la propuesta mientras otro equipo mantiene una reserva vigente de la rutina', async () => {
    const { send, first, options, proposal, confirm } = await setup()
    const reservedAt = morning - 120 * 60_000
    expect((await send(owner, options, reservedAt)).recoveries).toEqual([proposal])
    const reserved = await send(owner, {
      type: 'reserveWorkout', workoutId: proposal.workoutId, revision: first.snapshot!.active!.revision,
      device: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    }, reservedAt)
    expect(reserved.workoutReserved).toBe(true)
    expect((await send(owner, options, morning - 1)).recoveries).toEqual([])
    await expect(send(owner, confirm, morning - 1)).rejects.toMatchObject({ status: 409 })
    expect((await send(owner, options, morning)).recoveries).toEqual([proposal])
    expect((await send(owner, confirm, morning)).view.snapshot!.active!.days[1].workout?.id).toBe(proposal.workoutId)
  })

  it.each([
    { scenario: 'sin otra reserva', another: false },
    { scenario: 'tras reservar también la rutina del miércoles', another: true },
  ])('protege la rutina iniciada al vencer la reserva, $scenario', async ({ another }) => {
    const { send, first, options, proposal, confirm } = await setup()
    // La propuesta del martes sigue siendo válida a las 06:00 si no hubo actividad.
    expect((await send(owner, options, midnight)).recoveries).toEqual([proposal])
    await expect(send(owner, startWorkout(first, 0), midnight)).resolves.toMatchObject({ workoutReserved: true })
    expect((await send(owner, options, midnight + 120 * 60_000)).recoveries).toEqual([])
    if (another) {
      const afterExpiry = midnight + 121 * 60_000
      await expect(send(owner, startWorkout(first, 2), afterExpiry)).resolves.toMatchObject({ workoutReserved: true })
    }

    // A esta hora no queda ninguna reserva vigente.
    expect((await send(owner, options, morning)).recoveries).toEqual([])
    await expect(send(owner, confirm, morning)).rejects.toMatchObject({ status: 409 })
    expect((await send(owner, { type: 'view' }, morning)).view.snapshot).toEqual(first.snapshot)
  })

  it('exige la fecha original para iniciar sin bloquear la recuperación ante un error', async () => {
    const { send, first, options, proposal } = await setup()
    await expect(send(owner, { ...startWorkout(first, 0), scheduledDate: undefined }))
      .rejects.toMatchObject({ status: 400 })
    await expect(send(owner, { ...startWorkout(first, 0), scheduledDate: tuesday }))
      .rejects.toMatchObject({ status: 409 })
    expect((await send(owner, options)).recoveries).toEqual([proposal])
    expect((await send(owner, { type: 'view' })).view.snapshot).toEqual(first.snapshot)
  })

  it.each(['completo', 'parcial'])('rechaza la confirmación si se sincroniza un cierre %s', async kind => {
    const { send, first, options, proposal, confirm } = await setup()
    expect((await send(owner, options)).recoveries).toEqual([proposal])
    await send(owner, closing(first, kind === 'parcial'))
    expect((await send(owner, options)).recoveries).toEqual([])
    await expect(send(owner, confirm)).rejects.toMatchObject({ status: 409 })
    expect((await send(owner, { type: 'view' })).view.snapshot).toEqual(first.snapshot)
  })

  it('exige la revisión vigente y la propuesta exacta del titular, sin aceptar perfiles externos', async () => {
    const { send, first, second, options, proposal, confirm } = await setup()
    const profileId = second.snapshot!.profile.id
    for (const cmd of [options, confirm]) {
      await expect(send(owner, { ...cmd, profileId })).rejects.toMatchObject({ status: 400 })
      await expect(send(owner, { ...cmd, revision: cmd.revision - 1 })).rejects.toMatchObject({ status: 409 })
    }
    await expect(send(owner, { ...confirm, proposal: { ...proposal, profileId } })).rejects.toMatchObject({ status: 400 })
    await expect(send(owner, { ...confirm, confirm: false })).rejects.toMatchObject({ status: 400 })
    await expect(send(owner, { ...confirm, proposal: { ...proposal, time: '08:30' } }))
      .rejects.toMatchObject({ status: 409 })
    const other = { ...proposal, workoutId: second.snapshot!.active!.days[0].workout!.id }
    expect((await send(member, options)).recoveries).toEqual([other])
    await expect(send(member, confirm)).rejects.toMatchObject({ status: 409 })
    expect((await send(owner, { type: 'view' })).view.snapshot).toEqual(first.snapshot)
    await send(owner, confirm)
    expect((await send(member, options)).recoveries).toEqual([other])
    expect((await send(member, { type: 'view' })).view.snapshot).toEqual(second.snapshot)
  })
})
