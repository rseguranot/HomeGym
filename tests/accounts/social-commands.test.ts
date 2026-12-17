import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { Denied } from '../../server/port'
import { memoryStore } from '../../server/store'
import type { AccountCommand, AccountResult, Identity } from '../../src/contracts/accounts'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { workoutReport } from '../../src/integration/sync'
import type { Support } from '../../src/progress'
import { startSession, stepSession } from '../../src/training'
import { example } from '../domain/example'

const owner = { sub: 'dueno', name: 'Alex', email: 'alex@example.test' }
const ana = { sub: 'perfil-a', name: 'Ana', email: 'ana@example.test' }
const luis = { sub: 'perfil-b', name: 'Luis', email: 'luis@example.test' }
const carla = { sub: 'otro-grupo', name: 'Carla', email: 'carla@example.test' }
const monday = '2026-12-14'
const today = '2026-12-16'
const feeling = 'Comentario privado de la sesión de prueba'
const read = { type: 'familyBoard' } as const
const cheer = (targetId: string, support: Support = '👏') => ({ type: 'support', targetId, support } as const)
const parse = (body: unknown) => parseCommand(JSON.stringify(body))
const ageOf = (identity: Identity) => identity.sub === ana.sub ? 16 : example.age

function sessionTarget(board: NonNullable<AccountResult['board']>, profileId: string) {
  const member = board.members.find(row => row.id === profileId)
  expect(member?.sessions).toHaveLength(1)
  return member!.sessions[0].targetId
}

async function laboratory() {
  const store = memoryStore()
  let now = Date.parse(today + 'T12:00:00-04:00')
  const nextMonday = () => { now = Date.parse('2026-12-21T00:05:00-04:00') }
  async function post(identity: Identity, command: AccountCommand) {
    const access = { identity, ownerSub: owner.sub, allowTeens: true, now }
    const parsed = parse(command)
    return store.run(tx => execute(tx, access, parsed))
  }
  async function board(identity: Identity) {
    const result = await post(identity, read)
    expect(result.board).toBeDefined()
    return result.board!
  }
  async function join(identity: Identity, role: 'admin' | 'member' = 'member', householdId?: string) {
    const { invitationToken } = await post(owner, { type: 'invite', role, email: identity.email, householdId })
    return (await post(identity, { type: 'acceptInvite', token: invitationToken!, age: ageOf(identity) })).view
  }
  async function complete(identity: Identity) {
    const answers = { ...example, age: ageOf(identity) }
    const draft = await post(identity, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo', action: { type: 'generate', answers },
    })
    const { view } = await post(identity, {
      type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
    })
    const id = view.snapshot!.profile.id
    const plan = prepareAccountWorkout(view, today, { minutes: 2 })
    const start = Date.parse(today + 'T07:30:00-04:00')
    const { session } = stepSession(startSession(id, plan, start), {
      type: 'command', source: 'touch', id: 'cierre', atMs: start + plan.durationMs,
      command: { type: 'feedback', feedback: { feeling, difficulty: 'Adecuada' } },
    })
    const idempotencyKey = 'sesion-de-prueba'
    const report = workoutReport(id, { session, idempotencyKey })
    const retry = () => post(identity, { type: 'recordWorkout', idempotencyKey, report })
    await retry()
    return { id, retry }
  }

  const { view } = await post(owner, { type: 'createFamily', name: 'Robles', household: 'Norte' })
  return { post, join, complete, board, nextMonday, ownerId: view.snapshot!.profile.id, familyId: view.family!.id }
}

describe('Contrato de los comandos del tablón', () => {
  const target = JSON.stringify(['grupo', 'perfil', 'session', monday, 'rutina'])

  it('admite la lectura y las cinco reacciones con el identificador completo del logro', () => {
    expect(parse(read)).toEqual(read)
    const choices: Support[] = ['👏', '💪', '❤️', '¡Buen trabajo!', '¡Vamos, tú puedes!']
    for (const choice of choices) expect(parse(cheer(target, choice))).toEqual(cheer(target, choice))
  })

  it('rechaza texto libre, identificadores inválidos y datos que solo debe aportar el servidor', () => {
    for (const command of [
      { ...read, familyId: 'ajena' }, { ...read, profileId: 'otro' }, { ...read, today },
      { ...cheer(target), profileId: 'otro' }, { ...cheer(target), familyId: 'ajena' },
      { ...cheer(target), date: monday }, { ...cheer(target), support: 'Texto libre' },
      { ...cheer(target), support: ['👏'] }, { type: 'support', targetId: target },
      { ...cheer(target), targetId: 42 }, cheer(''), cheer('a'.repeat(769)),
    ]) {
      expect(() => parse(command), JSON.stringify(command)).toThrow(Denied)
    }
  })
})

describe('Tablón familiar con el motor de cuentas', () => {
  it('muestra integrantes activos de distintos hogares sin revelar datos privados ni invitaciones', async () => {
    const { post, join, complete, board, ownerId } = await laboratory()
    const { view } = await post(owner, { type: 'addHousehold', name: 'Sur' })
    const south = view.family!.households.find(row => row.name === 'Sur')!
    await join(ana, 'member', south.id)
    const { id: anaId } = await complete(ana)
    const luisId = (await join(luis)).snapshot!.profile.id
    await post(owner, { type: 'invite', role: 'member', email: carla.email })
    const visible = await board(luis)
    expect(visible).toMatchObject({ monday, today })
    expect(visible.members.map(row => row.id).sort()).toEqual([ownerId, anaId, luisId].sort())
    const teen = visible.members.find(row => row.id === anaId)
    expect(teen).toMatchObject({ name: ana.name, count: 1, minutes: 2, sessions: [{ date: today, minutes: 2 }] })
    expect(teen).not.toHaveProperty('weight')
    expect(visible.members.find(row => row.id === luisId)?.sessions).toEqual([])
    expect(visible.leaders).toEqual({ sessions: [anaId], minutes: [anaId] })
    expect(JSON.stringify(visible)).not.toContain(feeling)
    expect(JSON.stringify(visible)).not.toMatch(/@example\.test|feedback|answers|equipment|invitations/)
    await expect(post(carla, read)).rejects.toMatchObject({ status: 403 })
    await expect(post(carla, cheer(sessionTarget(visible, anaId)))).rejects.toMatchObject({ status: 403 })
  })

  it('atribuye el ánimo a la cuenta autenticada y mantiene una sola reacción al reintentar', async () => {
    const { post, join, complete, board, ownerId, familyId } = await laboratory()
    await join(ana)
    const { id: anaId } = await complete(ana)
    const targetId = sessionTarget(await board(owner), anaId)
    const command = cheer(targetId, '¡Buen trabajo!')
    expect(parse(command)).toEqual(command)
    const expected = { familyId, profileId: ownerId, date: today, targetId, support: command.support }
    const saved = await post(owner, command)
    expect(saved.board?.reactions).toEqual([expected])
    await post(owner, command)
    expect((await board(ana)).reactions).toEqual([expected])
    expect(await post(ana, { type: 'view' })).not.toHaveProperty('board')
  })

  it('al cambiar la semana admite la medalla visible y rechaza la sesión que salió del tablón', async () => {
    const { post, join, complete, board, nextMonday } = await laboratory()
    await join(ana)
    const { id } = await complete(ana)
    const previous = cheer(sessionTarget(await board(owner), id))
    await post(owner, previous)
    nextMonday()
    const visible = await board(owner)
    const member = visible.members.find(row => row.id === id)!
    expect(member.sessions).toEqual([])
    expect(visible.reactions).toEqual([])
    await expect(post(owner, previous)).rejects.toBeInstanceOf(Denied)
    const medal = member.medals.find(item => item.category === 'activity')!
    expect(medal.date).toBe('2026-12-20')
    await post(owner, cheer(medal.targetId, '❤️'))
    expect((await board(ana)).reactions).toMatchObject([{ targetId: medal.targetId, support: '❤️' }])
  })

  it('aísla familias incluso para el propietario y rechaza destinos ajenos o inexistentes', async () => {
    const { post, join, complete, board, familyId } = await laboratory()
    await join(ana)
    const { id: anaId } = await complete(ana)
    const first = await board(ana)
    const target = sessionTarget(first, anaId)
    expect((await join(carla, 'admin')).status).toBe('needsFamily')
    await expect(post(carla, read)).rejects.toMatchObject({ status: 403 })
    await expect(post(carla, cheer(target))).rejects.toMatchObject({ status: 403 })
    await post(carla, { type: 'createFamily', name: 'Pinos', household: 'Este' })
    const { id: carlaId } = await complete(carla)
    const second = await board(carla)
    const foreign = sessionTarget(second, carlaId)
    expect(second.members.map(row => row.id)).toEqual([carlaId])
    expect(JSON.stringify(second)).not.toContain(anaId)
    expect(JSON.stringify(await board(owner))).not.toContain(carlaId)
    const missing = JSON.stringify([familyId, anaId, 'session', today, 'inexistente'])
    for (const [who, targetId] of [[owner, foreign], [ana, foreign], [carla, target], [owner, missing]] as const) {
      const command = cheer(targetId)
      expect(parse(command)).toEqual(command)
      await expect(post(who, command)).rejects.toBeInstanceOf(Denied)
    }
    expect(await board(ana)).toEqual(first)
    expect(await board(carla)).toEqual(second)
  })

  it.each(['leave', 'delete'] as const)('depura los ánimos enviados y recibidos al ejecutar %s', async type => {
    const { post, join, complete, board, ownerId } = await laboratory()
    await join(ana)
    await join(luis)
    const { id: anaId, retry } = await complete(ana)
    const { id: luisId } = await complete(luis)
    const before = await board(owner)
    const toAna = cheer(sessionTarget(before, anaId))
    const toLuis = cheer(sessionTarget(before, luisId), '💪')
    await post(owner, toAna)
    await post(ana, toLuis)
    await post(owner, toLuis)
    expect((await board(luis)).reactions).toHaveLength(3)

    await post(ana, { type, confirm: true })
    const remaining = await board(luis)
    expect(remaining.members.map(row => row.id).sort()).toEqual([ownerId, luisId].sort())
    expect(remaining.reactions).toMatchObject([{ profileId: ownerId, targetId: toLuis.targetId }])
    expect(JSON.stringify(remaining)).not.toContain(anaId)
    await expect(post(ana, read)).rejects.toMatchObject({ status: 403 })
    await expect(post(ana, toLuis)).rejects.toMatchObject({ status: 403 })
    await expect(post(owner, toAna)).rejects.toBeInstanceOf(Denied)

    const back = await join(ana)
    if (type === 'leave') {
      expect(back.snapshot!.profile.id).toBe(anaId)
      await retry()
      expect((await post(ana, { type: 'workoutHistory' })).workouts).toHaveLength(1)
      expect((await board(luis)).members.find(row => row.id === anaId)?.sessions).toEqual([])
    } else {
      expect(back.snapshot!.profile.id).not.toBe(anaId)
    }
    expect((await board(ana)).reactions).toEqual(remaining.reactions)
  })
})
