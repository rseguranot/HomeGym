import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { AccountCommand, AccountView, Identity } from '../../src/contracts/accounts'
import type { Scheduled } from '../../src/progress'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const member = { sub: 'miembro', name: 'Pablo', email: 'pablo@example.test' }
const firstWeek = ['2027-01-25', '2027-01-27', '2027-01-29']
const nextMonday = '2027-02-01'

function schedule(view: AccountView, dates = firstWeek): Scheduled[] {
  const { active, profile } = view.snapshot!
  return dates.map(date => ({
    familyId: view.family!.id, profileId: profile.id, date,
    workoutId: active!.days.find(day => day.date === date)!.workout!.id,
  }))
}

async function setup() {
  const store = memoryStore()
  function send(identity: Identity, command: AccountCommand, date = firstWeek[0]) {
    const now = Date.parse(date + 'T12:00:00-04:00')
    const cmd = parseCommand(JSON.stringify(command))
    return store.run(tx => execute(tx, { identity, ownerSub: owner.sub, allowTeens: true, now }, cmd))
  }
  const { view } = await send(owner, { type: 'createFamily', name: 'Ceibas', household: 'Casa' })
  const key = 'board:' + view.family!.id
  const read = () => store.run(tx => tx.get<{ scheduled: Scheduled[] }>(key))
  async function prepare(identity: Identity) {
    const draft = await send(identity, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: example },
    })
    const revision = draft.view.snapshot!.revision
    return async () => (await send(identity, { type: 'planner', revision, action: { type: 'accept' } })).view
  }
  async function check(expected: Scheduled[]) {
    // Leer la fila persistida sin abrir el tablón ni registrar un cierre.
    const saved = await read()
    expect(saved).toMatchObject({ sessions: [], reactions: [] })
    expect(saved?.scheduled).toHaveLength(expected.length)
    for (const row of expected) expect(saved?.scheduled).toContainEqual(row)
  }
  return { send, read, prepare, check }
}

describe('Agenda del tablón familiar sin sesiones registradas', () => {
  it('sustituye la fecha de la rutina recuperada sin duplicarla en el tablón', async () => {
    const { prepare, send, check } = await setup()
    const view = await (await prepare(owner))()
    const revision = view.snapshot!.revision
    const today = '2027-01-26'
    const { recoveries } = await send(owner, { type: 'workoutOptions', revision }, today)
    const proposal = recoveries![0]
    const rows = schedule(view)
    await check(rows)
    const move = { type: 'reschedule', proposal, revision, confirm: true } as const
    await send(owner, move, today)
    await send(owner, move, today)
    await check([{ ...rows[0], date: proposal.to }, ...rows.slice(1)])
  })

  it('guarda solo familia, perfil, fecha e identificador al aceptar el plan, incluso al reintentar', async () => {
    const { prepare, read, check } = await setup()
    const accept = await prepare(owner)
    expect((await read())?.scheduled ?? []).toEqual([])
    const rows = schedule(await accept())
    await check(rows)
    await accept()
    await check(rows)
  })

  it('mantiene las fechas pasadas y agrega una sola vez los días elegidos para la semana siguiente', async () => {
    const { prepare, send, check } = await setup()
    const accept = await prepare(owner)
    const previous = await accept()
    const advance: AccountCommand = {
      type: 'advanceWeek', revision: previous.snapshot!.revision, monday: nextMonday,
      answers: { ...example, days: [1, 3] },
    }
    const { view } = await send(owner, advance, nextMonday)
    const rows = [...schedule(previous), ...schedule(view, ['2027-02-02', '2027-02-04'])]
    await check(rows)
    await send(owner, advance, nextMonday)
    await check(rows)
  })

  it('retira solo la agenda de quien sale aunque ambos perfiles entrenen los mismos días', async () => {
    const { prepare, send, check } = await setup()
    const invite = await send(owner, { type: 'invite', role: 'member', email: member.email })
    await send(member, { type: 'acceptInvite', token: invite.invitationToken!, age: example.age })
    const acceptOwner = await prepare(owner)
    const acceptMember = await prepare(member)
    const remaining = schedule(await acceptOwner())
    const leaving = schedule(await acceptMember())
    await check([...remaining, ...leaving])
    await send(member, { type: 'leave', confirm: true })
    await check(remaining)
  })
})
