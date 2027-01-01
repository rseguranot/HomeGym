import { login, sendCommand } from '../../src/data/accountClient'
import { loadFood } from '../../src/integration/food'
import { kitchenShare } from '../../src/integration/kitchen'
import { example } from '../domain/example'

export async function create() {
  await login('lab-alex')
  await sendCommand({ type: 'createFamily', name: 'Robles', household: 'Centro' })
  return (await sendCommand({ type: 'invite', role: 'member', email: 'ana@example.test' }))
    .invitationToken!
}

export async function inviteBudgetAdmin() {
  return (await sendCommand({ type: 'invite', role: 'admin', email: 'mar@example.test' })).invitationToken!
}

export async function createSecondFamily(token: string) {
  await login('lab-mar')
  await sendCommand({ type: 'acceptInvite', token, age: 25 })
  await sendCommand({ type: 'createFamily', name: 'Ceibas', household: 'Casa' })
}

export async function accept(token: string) {
  await login('lab-ana')
  await sendCommand({ type: 'acceptInvite', token, age: 25 })
}

export async function acceptPlan(portions: number) {
  const before = (await sendCommand({ type: 'view' })).view
  const draft = await sendCommand({
    type: 'planner',
    revision: before.snapshot!.revision,
    timeZone: 'America/La_Paz',
    action: {
      type: 'generate',
      answers: { ...example, diet: portions === 1 ? 'Vegana' : 'Variada' },
    },
  })
  const { view } = await sendCommand({
    type: 'planner',
    revision: draft.view.snapshot!.revision,
    action: { type: 'accept' },
  })
  return view
}

export async function authorize(portions: number) {
  const view = await acceptPlan(portions)
  const initial = await loadFood({ mode: 'account', view })
  const ready = await initial.change({ type: 'portions', portions })
  if (ready.status !== 'ready') throw new Error('Faltan porciones')
  const week = ready.acceptedWeek()
  const share = kitchenShare(ready, {
    profileIds: view.family!.members.map((m) => m.id),
    shared: week.slice(0, 5).map((day) => ({ date: day.date, slot: 'Cena' })),
    absences: portions === 1 ? [] : [{ date: week[0].date, slot: 'Cena' }],
  })
  const command = { type: 'shareKitchen', share, revision: 0 } as const
  await sendCommand(command)
  return (await sendCommand(command)).kitchen!.revision
}

export async function projection() {
  return (await sendCommand({ type: 'kitchen' })).kitchen!.combined
}

export async function extend(kind: 'month' | 'fortnight') {
  const { view, kitchen } = await sendCommand({ type: 'kitchen' })
  const personal = await loadFood({ mode: 'account', view })
  const monday = personal.plan.agenda.monday
  const period =
    kind === 'month' ? { month: monday.slice(0, 7) } : { start: monday, days: 14 as const }
  const next = await personal.change({ type: 'period', period })
  if (next.status !== 'ready') throw new Error('Faltan porciones')
  const days = next.plan.menu.days
  const shared = days.flatMap((day) => day.dishes.map((d) => ({ date: day.date, slot: d.slot })))
  const share = kitchenShare(next, {
    period,
    profileIds: view.family!.members.map((m) => m.id),
    shared,
    absences: next.plan.profile.portions === 1 ? [] : [shared[4]],
  })
  const command = { type: 'shareKitchen', revision: kitchen!.revision, share } as const
  const sent = await sendCommand(command)
  const repeated = await sendCommand(command)
  return {
    days: days.length,
    first: days[0].date,
    last: days.at(-1)!.date,
    bytes: new TextEncoder().encode(JSON.stringify(command)).length,
    revision: sent.kitchen!.revision,
    retry: repeated.kitchen!.revision,
  }
}

export async function withdraw() {
  const { kitchen } = await sendCommand({ type: 'kitchen' })
  return (await sendCommand({ type: 'shareKitchen', revision: kitchen!.revision, share: null }))
    .kitchen!.revision
}
