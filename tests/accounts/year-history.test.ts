import { expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { Answers, Snapshot } from '../../src/contracts'
import type { AccountCommand, Identity } from '../../src/contracts/accounts'
import { shift } from '../../src/progress/core'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const member = { sub: 'miembro', name: 'Pablo', email: 'pablo@example.test' }
const firstMonday = '2026-01-05'

it('conserva 54 semanas anteriores y al dar de baja al titular mantiene el historial de la otra cuenta', async () => {
  const store = memoryStore()
  let monday = firstMonday
  function send(identity: Identity, command: AccountCommand) {
    const now = Date.parse(monday + 'T12:00:00-04:00')
    const cmd = parseCommand(JSON.stringify(command))
    return store.run(tx => execute(tx, { identity, ownerSub: owner.sub, allowTeens: true, now }, cmd))
  }
  async function activate(identity: Identity, answers: Answers) {
    const draft = await send(identity, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers },
    })
    const accepted = await send(identity, {
      type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
    })
    return accepted.view.snapshot!
  }
  async function advance(identity: Identity, current: Snapshot, answers: Answers) {
    const { view } = await send(identity, { type: 'advanceWeek', revision: current.revision, monday, answers })
    expect(view.snapshot?.active?.monday).toBe(monday)
    return view.snapshot!
  }
  async function history(identity: Identity) {
    const { exported } = await send(identity, { type: 'export' })
    const { weeks } = await send(identity, { type: 'weekHistory' })
    const { timeline } = await send(identity, { type: 'progressTimeline' })
    return { exported, weeks, timeline }
  }

  await send(owner, { type: 'createFamily', name: 'Ceibas', household: 'Casa' })
  const invite = await send(owner, { type: 'invite', role: 'member', email: member.email })
  await send(member, { type: 'acceptInvite', token: invite.invitationToken!, age: example.age })
  const otherAnswers = { ...example, days: [1, 3] }
  const other = await activate(owner, otherAnswers)
  let current = await activate(member, example)
  const accepted: Snapshot[] = []
  for (let week = 1; week <= 54; week++) {
    monday = shift(firstMonday, 7 * week)
    if (week === 1) await advance(owner, other, otherAnswers)
    accepted.push(current)
    current = await advance(member, current, { ...example, time: week % 2 ? '18:15' : '07:30' })
  }

  const { exported, weeks, timeline } = await history(member)
  expect(exported).toHaveProperty('snapshot', current)
  expect(exported).toHaveProperty('weeks', accepted)
  const previous = [...accepted].reverse().map(snapshot => snapshot.active!)
  expect(weeks).toMatchObject(previous.map(plan => ({
    monday: plan.monday,
    days: plan.days.map(({ date, workout }) => workout ? { date, title: workout.title } : { date }),
  })))
  expect(timeline).toMatchObject([current.active!, ...previous].map((plan, index) => ({
    kind: 'plan', date: plan.monday, title: index === 0 ? 'Plan actual' : 'Plan aceptado',
    detail: '3 sesiones previstas',
  })))

  const remaining = await history(owner)
  expect(remaining.exported).toHaveProperty('weeks', [other])
  expect(remaining.weeks).toHaveLength(1)
  expect(remaining.timeline).toHaveLength(2)
  const deleted = await send(member, { type: 'delete', confirm: true })
  expect(deleted.deletedProfileId).toBe(current.profile.id)
  for (const type of ['export', 'weekHistory', 'progressTimeline'] as const) {
    await expect(send(member, { type })).rejects.toMatchObject({ status: 403 })
  }
  expect(await history(owner)).toEqual(remaining)
}, 20_000)
