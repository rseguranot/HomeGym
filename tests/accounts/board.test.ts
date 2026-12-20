import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { board, publishWorkout } from '../../server/accounts/board'
import { accountKey, type Account } from '../../server/accounts/model'
import { recordWorkout } from '../../server/accounts/workouts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { AccountView, Identity } from '../../src/contracts/accounts'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { workoutReport } from '../../src/integration/sync'
import { startSession, stepSession, type Command } from '../../src/training'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const member = { sub: 'miembro', name: 'Pablo', email: 'pablo@example.test' }
const admin = { sub: 'otra', name: 'Nora', email: 'nora@example.test' }
const monday = '2027-01-25'
const wednesday = '2027-01-27'
const sunday = '2027-01-31'
const time = (date: string) => Date.parse(date + 'T12:00:00-04:00')
const read = { type: 'familyBoard' } as const
const cheer = (targetId: string, support = '👏') => ({ type: 'support', targetId, support })

async function setup() {
  const store = memoryStore()
  let now = time(monday)
  const at = (ms: number) => { now = ms }
  async function send(identity: Identity, body: unknown) {
    const cmd = parseCommand(JSON.stringify(body))
    return store.run(tx => execute(tx, { identity, ownerSub: owner.sub, allowTeens: true, now }, cmd))
  }
  async function join(who: Identity, age = 25, role = 'member') {
    const { invitationToken } = await send(owner, { type: 'invite', role, email: who.email })
    return (await send(who, { type: 'acceptInvite', token: invitationToken, age })).view
  }
  async function activate(who: Identity, age = 25, days = [0, 2, 6]) {
    const answers = { ...example, days, age, ...(age >= 18 && { weightKg: 71.5, heightCm: 172 }) }
    const { view } = await send(who, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers },
    })
    return (await send(who, { type: 'planner', revision: view.snapshot!.revision, action: { type: 'accept' } })).view
  }
  const family = async (who = owner) => (await send(who, read)).board!
  await send(owner, { type: 'createFamily', name: 'Familia de prueba', household: 'Casa' })
  return { store, send, join, activate, family, at }
}

function closing(view: AccountView, date = monday, endedAtMs = time(date), partial = false) {
  const profileId = view.snapshot!.profile.id
  const plan = prepareAccountWorkout(view, date, { minutes: 2 })
  let session = startSession(profileId, plan, endedAtMs - (partial ? 9_000 : plan.durationMs))
  const command = (action: Command) => {
    session = stepSession(session, {
      type: 'command', id: 'orden-' + session.revision, source: 'touch', atMs: endedAtMs, command: action,
    }).session
  }
  if (partial) {
    command({ type: 'finish' })
    command({ type: 'confirm' })
  }
  command({ type: 'feedback', feedback: { feeling: 'Comentario privado de prueba', difficulty: 'Fácil' } })
  const idempotencyKey = 'clave-' + date
  return { type: 'recordWorkout', idempotencyKey, report: workoutReport(profileId, { session, idempotencyKey }) }
}

describe('Tablón privado de cuentas', () => {
  it('cuenta la semana sin entrenamientos al comparar 1 de 2 con 1 de 1 en el mes', async () => {
    const { send, join, activate, family, at } = await setup()
    await join(member)
    at(time('2027-01-18'))
    const previous = (await activate(owner, 25, [0])).snapshot!
    at(time(monday))
    const { view } = await send(owner, {
      type: 'advanceWeek', revision: previous.revision, monday, answers: previous.answers,
    })
    const other = await activate(member, 25, [0])
    await send(owner, closing(view))
    await send(member, closing(other))
    at(time('2027-02-01'))
    const [half, full] = (await family()).members
    expect(half.medals.map(item => item.category)).not.toContain('personOfMonth')
    expect(full.medals.map(item => item.category)).toContain('personOfMonth')
    expect(half.medals.map(item => item.category)).toContain('activity')
  })

  it.each([[30000, 1], [30001, 0]])('limita el adelanto del reloj a 30 segundos (%i ms)', async (delay, count) => {
    const { send, activate, family, at } = await setup()
    const view = await activate(owner)
    const now = Date.parse(monday + 'T23:59:59-04:00')
    at(now)
    const saved = closing(view, monday, now + delay)
    await send(owner, saved)
    await send(owner, saved)
    const sessions = (await family()).members[0].sessions
    expect(sessions).toHaveLength(count)
    if (count) expect(sessions[0].date).toBe(monday)
  })

  it('publica solo cierres completos nuevos y omite las respuestas y los datos privados del plan', async () => {
    const { store, join, send, activate, family, at } = await setup()
    await join(member, 17)
    const adult = await activate(owner)
    const teen = await activate(member, 17)
    const saved = closing(adult)
    await send(owner, saved)
    await send(owner, saved)
    await send(member, closing(teen))
    at(time(wednesday))
    await send(member, closing(teen, wednesday, time(wednesday), true))
    await send(owner, closing(adult, sunday))
    const result = await family(member)
    const ids = result.members.map(row => row.id)
    expect(result.members.map(row => [row.count, row.minutes])).toEqual([[1, 2], [1, 2]])
    expect(result.leaders).toEqual({ sessions: ids, minutes: ids })
    expect(result).toEqual(await family())
    const raw = await store.run(tx => tx.get('board:' + adult.family!.id))
    expect(result.members[0].weight).toMatchObject({ initial: 'Sin registro', current: 'Sin registro' })
    expect(result.members[1]).not.toHaveProperty('weight')
    expect(JSON.stringify([raw, result])).not.toMatch(/71\.5|height|feedback|feeling|privado|equipment|location|age"|email|sets"|startedAtMs|endedAtMs/i)
    expect((await send(member, { type: 'workoutHistory' })).workouts).toHaveLength(2)
  })

  it('mantiene privado un peso anterior a la edad adulta acreditada por el servidor', async () => {
    const { send, join, activate, family } = await setup()
    await join(member, 18)
    await activate(owner)
    const adult = await activate(member, 18)
    const day = { date: '2025-12-25', weight: { unit: 'lb', value: 167.5 }, measures: { waist: 81.25 } }
    await send(member, { type: 'saveJournal', revision: 0, day })

    const privateJournal = (await send(member, { type: 'readJournal' })).journal!
    expect(privateJournal.records).toEqual([{ ...day, adult: true }])
    expect((await send(owner, { type: 'readJournal' })).journal!.records).toEqual([])

    for (const viewer of [owner, member]) {
      const result = await family(viewer)
      expect(result.members.some(row => row.id === adult.snapshot!.profile.id)).toBe(true)
      const body = JSON.stringify(result)
      expect(body).not.toContain(day.date)
      expect(body).not.toContain('167.5')
      expect(body).not.toContain('81.25')
    }
  })

  it('proyecta solo los pesos elegibles en libras para ambos hogares y los retira al salir', async () => {
    const { send, join, activate, family, at } = await setup()
    await activate(owner)
    const { view } = await send(owner, { type: 'addHousehold', name: 'Sur' })
    const south = view.family!.households.find(home => home.name === 'Sur')!
    const { invitationToken } = await send(owner, { type: 'invite', role: 'member', email: member.email, householdId: south.id })
    const { view: relative } = await send(member, { type: 'acceptInvite', token: invitationToken, age: 18 })
    await join(admin, 25, 'admin')
    await send(admin, { type: 'createFamily', name: 'Familia aparte', household: 'Casa aparte' })

    await send(member, { type: 'saveJournal', revision: 0,
      day: { date: monday, weight: { unit: 'kg', value: 45.359237 }, measures: { waist: 89.25 } } })
    at(time(wednesday))
    await send(member, { type: 'saveJournal', revision: 1, day: { date: wednesday, weight: { unit: 'lb', value: 98 } } })
    const profile = relative.snapshot!.profile.id
    const expected = { unit: 'lb', initial: { value: 100 }, current: { value: 98 },
      thisWeek: { delta: -2, direction: 'Bajó' }, sinceStart: { delta: -2, direction: 'Bajó' } }
    for (const viewer of [owner, member]) {
      const result = await family(viewer)
      expect(result.members.find(row => row.id === profile)?.weight).toEqual(expected)
      expect(JSON.stringify(result)).not.toMatch(/89\.25|45\.359237|adultObservedOn|ageObservedOn/)
    }
    expect((await family(admin)).members.some(row => row.id === profile)).toBe(false)
    expect((await send(member, { type: 'readJournal' })).journal?.records.map(row => row.date))
      .toEqual([monday, wednesday])

    // La edad es la observada en la fecha de ingreso, aunque se lea en otro año.
    at(time('2028-01-31'))
    const result = (await family()).members.find(row => row.id === profile)
    expect(result?.weight).toEqual({ ...expected, thisWeek: 'Sin registro' })
    await send(member, { type: 'leave', confirm: true })
    expect((await family()).members.some(row => row.id === profile)).toBe(false)
    await expect(family(member)).rejects.toMatchObject({ status: 403 })
  })

  it('conserva el diario previo de una cuenta antigua y acredita la edad a partir de un nuevo guardado', async () => {
    const { store, send, activate, family, at } = await setup()
    const view = await activate(owner)
    const key = accountKey(view.snapshot!.profile.id)
    const past = { date: monday, weight: { unit: 'lb', value: 174 } }
    await send(owner, { type: 'saveJournal', revision: 0, day: past })
    await store.run(async tx => {
      const account = (await tx.get<Account>(key))!
      delete account.adultObservedOn
      tx.put(key, account)
    })
    expect((await family()).members[0].weight).toMatchObject({ initial: 'Sin registro', current: 'Sin registro' })

    at(time(wednesday))
    const current = { date: wednesday, weight: { unit: 'lb', value: 173 } }
    await expect(send(owner, { type: 'saveJournal', revision: 0, day: current })).rejects.toMatchObject({ status: 409 })
    expect(await store.run(tx => tx.get<Account>(key))).not.toHaveProperty('adultObservedOn')
    await send(owner, { type: 'saveJournal', revision: 1, day: current })
    expect((await send(owner, { type: 'readJournal' })).journal?.records).toHaveLength(2)
    expect((await family()).members[0].weight).toEqual({ unit: 'lb',
      initial: { value: 173 }, current: { value: 173 },
      thisWeek: 'Sin registro', sinceStart: 'Sin registro' })
  })

  it('impide ver o reaccionar fuera del grupo, incluso con un destino real copiado o una vista adulterada', async () => {
    const { store, send, join, activate, family } = await setup()
    await expect(send(member, read)).rejects.toMatchObject({ status: 403 })
    await join(admin, 25, 'admin')
    await expect(send(admin, read)).rejects.toMatchObject({ status: 403 })
    const other = (await send(admin, { type: 'createFamily', name: 'Otra familia', household: 'Sur' })).view
    const view = await activate(owner)
    await send(owner, closing(view))
    const target = (await family()).members[0].sessions[0].targetId
    expect((await family(admin)).members[0].count).toBe(0)
    await expect(send(admin, cheer(target))).rejects.toMatchObject({ status: 403 })
    await expect(send(owner, cheer(target, 'Texto libre'))).rejects.toMatchObject({ status: 400 })
    await expect(send(owner, { ...cheer(target), profileId: 'otro' })).rejects.toMatchObject({ status: 400 })
    await expect(store.run(tx => board(tx, { ...other, family: view.family }, time(monday), read)))
      .rejects.toMatchObject({ status: 403 })
    await expect(store.run(tx => publishWorkout(tx, other, closing(view).report, time(monday))))
      .rejects.toMatchObject({ status: 403 })
    expect((await family()).reactions).toEqual([])
  })

  it('no importa otros cierres privados del perfil al publicar una sesión nueva', async () => {
    const { store, send, activate, family, at } = await setup()
    const view = await activate(owner)
    const earlier = closing(view)
    await store.run(tx => recordWorkout(tx, view, earlier.idempotencyKey, earlier.report))
    at(time(wednesday))
    await send(owner, closing(view, wednesday))
    await send(owner, earlier)
    expect((await family()).members[0].sessions.map(item => item.date)).toEqual([wednesday])
    expect((await send(owner, { type: 'workoutHistory' })).workouts).toHaveLength(2)
  })

  it('usa el domingo dominicano, recalcula empates y conserva los últimos cierres al cambiar de mes', async () => {
    const { send, join, activate, family, at } = await setup()
    await join(member)
    const a = await activate(owner, 25, [6])
    const b = await activate(member, 25, [6])
    const late = Date.parse('2027-02-01T03:59:59Z')
    at(late)
    await send(owner, closing(a, sunday, late))
    const before = await family()
    expect(before.today).toBe(sunday)
    expect(before.members[0].sessions[0].date).toBe(sunday)
    expect(before.members[1].medals).toEqual([])
    await send(member, closing(b, sunday, late))
    const winners = await family()
    const categories = ['activity', 'consistency', 'goals', 'personOfMonth']
    for (const row of winners.members) expect(row.medals.map(m => m.category)).toEqual(categories)
    const medal = winners.members[0].medals[0].targetId
    const session = winners.members[0].sessions[0].targetId
    await send(member, cheer(session))
    at(late + 1000)
    const next = await family()
    expect(next.monday).toBe('2027-02-01')
    expect(next.members[0].count).toBe(0)
    expect(next.members[0].medals.map(m => m.category)).toEqual(categories)
    expect(next.reactions).toEqual([])
    await expect(send(member, cheer(session))).rejects.toMatchObject({ status: 403 })
    await send(member, cheer(medal))
    expect((await family()).reactions).toHaveLength(1)
    at(time('2027-02-08'))
    expect((await family()).members[0].medals.map(m => m.category)).toEqual(['personOfMonth'])
    expect((await family()).reactions).toEqual([])
  })

  it('recupera un cierre no consultado y depura las semanas vencidas al guardar actividad', async () => {
    const { store, send, activate, family, at } = await setup()
    const view = await activate(owner)
    const key = 'board:' + view.family!.id
    await send(owner, closing(view))
    const first = (await family()).members[0].sessions[0]
    await send(owner, cheer(first.targetId))
    at(time('2027-02-01'))
    expect((await family()).members[0].medals.map(m => m.category)).toEqual([
      'activity', 'consistency', 'personOfMonth',
    ])
    at(time('2027-03-01'))
    expect((await family()).members[0].medals).toEqual([])
    // La fecha real de cierre prevalece sobre la del plan antiguo, incluso sin conexión.
    await send(owner, closing(view, wednesday, time('2027-03-01')))
    const current = await family()
    expect(current.members[0].sessions.map(item => item.date)).toEqual(['2027-03-01'])
    const raw = await store.run(tx => tx.get(key))
    expect(raw).toMatchObject({ scheduled: [], reactions: [], sessions: [{ date: '2027-03-01' }] })
  })

  it('acota la cantidad de apoyos guardados y conserva los más recientes', async () => {
    const { store, send, join, activate, family, at } = await setup()
    const third = { sub: 'tercero', email: 'luz@example.test', name: 'Luz' }
    const people = [owner, member, third]
    await join(member)
    await join(third)
    const views = await Promise.all(people.map(person => activate(person)))
    at(time(sunday))
    for (const [i, person] of people.entries()) {
      for (const date of [monday, wednesday, sunday]) await send(person, closing(views[i], date))
    }
    const board = await family()
    const targets = board.members.flatMap(row => [...row.sessions, ...row.medals].map(item => item.targetId))
    const supports = ['👏', '💪', '❤️', '¡Buen trabajo!', '¡Vamos, tú puedes!']
    const votes = people.flatMap(person => targets.flatMap(id => supports.map(text => ({ person, cmd: cheer(id, text) }))))
    for (const { person, cmd } of votes.slice(0, 161)) await send(person, cmd)
    const result = await family()
    expect(result.reactions).toHaveLength(160)
    expect(result.reactions.at(-1)).toMatchObject({
      targetId: votes[160].cmd.targetId, support: votes[160].cmd.support,
    })
    const raw = await store.run(tx => tx.get<{ reactions: unknown[] }>('board:' + views[0].family!.id))
    expect(raw?.reactions).toHaveLength(160)
  })

  it('guarda apoyos concurrentes una vez y borra los enviados y recibidos cuando alguien sale', async () => {
    const { store, send, join, activate, family, at } = await setup()
    await join(member)
    const a = await activate(owner)
    const b = await activate(member)
    const first = closing(b)
    await Promise.all([send(owner, closing(a)), send(member, first)])
    const [left, right] = (await family()).members.map(row => row.sessions[0].targetId)
    await Promise.all([send(owner, cheer(right)), send(member, cheer(left)), send(owner, cheer(right))])
    const result = await family()
    expect(result.reactions).toHaveLength(2)
    expect(result.reactions).toContainEqual({
      familyId: a.family!.id, profileId: a.snapshot!.profile.id, targetId: right, support: '👏', date: monday,
    })
    await send(member, { type: 'leave', confirm: true })
    await expect(store.run(tx => board(tx, b, time(monday), read))).rejects.toMatchObject({ status: 403 })
    const raw = await store.run(tx => tx.get('board:' + a.family!.id))
    expect(JSON.stringify(raw)).not.toContain(b.snapshot!.profile.id)
    expect((await family()).reactions).toEqual([])
    await join(member)
    await send(member, first)
    expect((await family()).members.map(row => row.count)).toEqual([1, 0])
    await expect(send(owner, cheer(right))).rejects.toMatchObject({ status: 403 })
    at(time(wednesday))
    await send(member, closing(b, wednesday))
    expect((await family()).members.map(row => row.count)).toEqual([1, 1])
    await send(member, { type: 'delete', confirm: true })
    expect(JSON.stringify(await family())).not.toContain(b.snapshot!.profile.id)
  })
})
