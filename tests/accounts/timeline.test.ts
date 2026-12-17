import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { AccountView, Identity } from '../../src/contracts/accounts'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { workoutReport } from '../../src/integration/sync'
import type { Activity } from '../../src/progress'
import { startSession, stepSession } from '../../src/training'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const member = { sub: 'miembro', name: 'Pablo', email: 'pablo@example.test' }
const monday = '2027-01-25'
const sunday = '2027-01-31'
const nextMonday = '2027-02-01'
const day = { date: '2027-01-30', weight: { value: 160, unit: 'lb' }, measures: { waist: 82 } }
const note = 'Comentario privado de la sesión de prueba'

async function setup(age = 25, sharedDays?: number[]) {
  const store = memoryStore()
  let now = Date.parse(monday + 'T12:00:00-04:00')
  async function send(identity: Identity, body: unknown) {
    const cmd = parseCommand(JSON.stringify(body))
    return store.run(tx => execute(tx, { identity, ownerSub: owner.sub, allowTeens: true, now }, cmd))
  }
  async function activate(identity: Identity, age: number, days: number[]) {
    const draft = await send(identity, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: { ...example, age, days } },
    })
    return (await send(identity, {
      type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
    })).view
  }
  async function join() {
    const invite = await send(owner, { type: 'invite', role: 'member', email: member.email })
    return (await send(member, { type: 'acceptInvite', token: invite.invitationToken, age })).view
  }
  function advance(identity: Identity, view: AccountView) {
    return send(identity, {
      type: 'advanceWeek', revision: view.snapshot!.revision, monday: nextMonday,
      answers: { ...view.snapshot!.answers, days: [0] },
    })
  }
  await send(owner, { type: 'createFamily', name: 'Ceibas', household: 'Casa' })
  await join()
  const first = await activate(owner, example.age, sharedDays ?? example.days)
  const second = await activate(member, age, sharedDays ?? [1, 3])
  now = Date.parse(nextMonday + 'T12:00:00-04:00')
  const read = async (identity: Identity) => (await send(identity, { type: 'progressTimeline' })).timeline!
  const board = async (identity: Identity) => (await send(identity, { type: 'familyBoard' })).board!
  const storedBoard = () => store.run(tx => tx.get<{ sessions: Activity[] }>('board:' + first.family!.id))
  return { send, read, first, second, join, advance, board, storedBoard }
}

function closing(view: AccountView, scheduledDate = '2027-01-29') {
  const profileId = view.snapshot!.profile.id
  const plan = prepareAccountWorkout(view, scheduledDate, { minutes: 2 })
  // El cierre ocurrió el domingo a las 23:45 en Santo Domingo.
  const atMs = Date.parse('2027-02-01T03:45:00Z')
  const { session } = stepSession(startSession(profileId, plan, atMs - plan.durationMs), {
    type: 'command', id: 'cierre', source: 'touch', atMs,
    command: { type: 'feedback', feedback: { difficulty: 'Adecuada', feeling: note } },
  })
  const idempotencyKey = 'cierre-' + scheduledDate
  return { type: 'recordWorkout', idempotencyKey, report: workoutReport(profileId, { session, idempotencyKey }) }
}

describe('Línea de tiempo privada de cuentas', () => {
  it('ordena el plan actual, un cierre sincronizado tarde y la semana anterior sin duplicar el cierre', async () => {
    const { send, read, first, advance } = await setup()
    const pending = closing(first)
    await advance(owner, first)
    const { receipt } = await send(owner, pending)
    expect(receipt?.workoutId).toBe(pending.report.workoutId)
    expect((await send(owner, pending)).receipt).toEqual(receipt)
    const rows = await read(owner)
    expect(rows).toMatchObject([
      { kind: 'plan', date: nextMonday, title: 'Plan actual', detail: '1 sesión prevista' },
      { kind: 'session', date: '2027-01-31', title: 'Sesión completada', detail: expect.stringMatching(/^2 min\b/) },
      { kind: 'plan', date: monday, title: 'Plan aceptado', detail: '3 sesiones previstas' },
    ])
    expect(JSON.stringify(rows)).not.toContain(note)
    expect(JSON.stringify(rows)).not.toContain(first.snapshot!.profile.id)
    expect(await read(member)).toMatchObject([
      { kind: 'plan', date: monday, title: 'Plan actual', detail: '2 sesiones previstas' },
    ])
  })

  it('acredita el domingo a enero y a la semana anterior una sola vez sin publicar la valoración', async () => {
    const { send, first, advance, board, storedBoard } = await setup(25, [6])
    const pending = closing(first, sunday)
    await advance(owner, first)
    const id = first.snapshot!.profile.id
    expect((await board(member)).members.find(row => row.id === id)?.medals).toEqual([])

    const { receipt } = await send(owner, pending)
    expect(receipt?.workoutId).toBe(pending.report.workoutId)
    expect((await send(owner, pending)).receipt).toEqual(receipt)
    const visible = await board(member)
    expect(visible.monday).toBe(nextMonday)
    expect(visible.members.find(row => row.id === id)).toMatchObject({
      count: 0, sessions: [],
      medals: ['activity', 'consistency', 'goals', 'personOfMonth'].map(category => ({ date: sunday, category })),
    })
    expect(visible.members.find(row => row.id !== id)?.medals).toEqual([])
    const stored = await storedBoard()
    expect(stored?.sessions).toMatchObject([
      { profileId: id, workoutId: pending.report.workoutId, date: sunday, complete: true },
    ])
    expect(JSON.stringify([stored, visible])).not.toMatch(/feedback|feeling|Comentario privado/i)
  })

  it('conserva el cierre archivado en privado si el titular salió y volvió al mismo grupo antes de enviarlo', async () => {
    const { send, read, second, advance, join, board, storedBoard } = await setup(25, [6])
    const pending = closing(second, sunday)
    await advance(member, second)
    await send(member, { type: 'leave', confirm: true })
    const restored = await join()
    expect(restored.family!.id).toBe(second.family!.id)
    expect(restored.snapshot!.profile.id).toBe(second.snapshot!.profile.id)
    const before = await board(owner)
    const stored = await storedBoard()

    await send(member, pending)
    expect((await send(member, { type: 'workoutHistory' })).workouts).toMatchObject([
      { workoutId: pending.report.workoutId, complete: true, feedback: { feeling: note } },
    ])
    expect((await read(member)).filter(row => row.kind === 'session')).toMatchObject([
      { date: sunday, title: 'Sesión completada' },
    ])
    expect(await board(owner)).toEqual(before)
    expect(await storedBoard()).toEqual(stored)
  })

  it('convierte el peso en la unidad de su titular y separa registros de la misma fecha', async () => {
    const { send, read } = await setup()
    await send(owner, { type: 'saveJournal', revision: 0, day })
    await send(member, { type: 'saveJournal', revision: 0, day: { date: day.date, measures: { arms: 31 } } })
    const entries = async (identity: Identity) => (await read(identity)).filter(row => row.kind === 'journal')
    expect(await entries(owner)).toMatchObject([{ date: day.date, detail: 'Peso 160 lb · Cintura 82 cm' }])
    await send(owner, { type: 'setWeightUnit', unit: 'kg' })
    expect(await entries(owner)).toMatchObject([{ date: day.date, detail: 'Peso 72.57 kg · Cintura 82 cm' }])
    expect(await entries(member)).toMatchObject([{ date: day.date, detail: 'Brazos 31 cm' }])
    await send(owner, { type: 'removeJournal', revision: 1, date: day.date })
    expect(await entries(owner)).toEqual([])
    expect(await entries(member)).toHaveLength(1)
  })

  it('conserva el plan adolescente y excluye sus medidas de ambas líneas de tiempo', async () => {
    const { send, read } = await setup(16)
    const { journal } = await send(member, { type: 'saveJournal', revision: 0, day })
    expect(journal?.records).toEqual([{ ...day, adult: false }])
    expect(await read(member)).toMatchObject([{ kind: 'plan', date: monday, detail: '2 sesiones previstas' }])
    expect(await read(owner)).toMatchObject([{ kind: 'plan', date: monday, detail: '3 sesiones previstas' }])
  })

  it('rechaza un perfil indicado por el cliente y bloquea la consulta al salir de la familia', async () => {
    const { send, read, second } = await setup()
    await expect(send(owner, { type: 'progressTimeline', profileId: second.snapshot!.profile.id }))
      .rejects.toMatchObject({ status: 400 })
    await send(member, { type: 'leave', confirm: true })
    await expect(read(member)).rejects.toMatchObject({ status: 403 })
  })
})
