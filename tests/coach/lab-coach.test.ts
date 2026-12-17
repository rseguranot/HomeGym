import { expect, it } from 'vitest'
import { memoryStore } from '../../server/store'
import { labExecute, labCoach, labOwner } from '../../server/lab-coach'
import { familyKey, type Family } from '../../server/accounts/model'
import { coachBudget } from '../../src/coach'
import { labProfiles } from '../../src/contracts/lab'
import type { AccountCommand } from '../../src/contracts/accounts'
import type { Store } from '../../server/port'
import { example } from '../domain/example'

const now = Date.UTC(2026, 11, 14, 15)
const access = { identity: labOwner, ownerSub: labOwner.sub, allowTeens: true, now }
const question = JSON.stringify({ type: 'ask', id: 'consulta_01', text: '¿Qué toca hoy?' })

async function setup() {
  const store = memoryStore()
  const send = (command: AccountCommand) => store.run((tx) => labExecute(tx, access, command))
  const created = await send({ type: 'createFamily', name: 'Demo', household: 'Centro' })
  const familyId = created.view.family!.id
  const draft = await send({
    type: 'planner',
    revision: created.view.snapshot!.revision,
    action: { type: 'generate', answers: example },
  })
  await send({
    type: 'planner',
    revision: draft.view.snapshot!.revision,
    action: { type: 'accept' },
  })
  const usage = () => coachBudget(store, () => now).usage(access, familyId)
  return { store, familyId, usage }
}

it('cobra una sola vez con las políticas del laboratorio y rechaza la suplantación', async () => {
  const { store, usage } = await setup()
  const send = () => labCoach(store, access, question, () => true)
  const pair = await Promise.all([send(), send()])
  expect(pair.filter((x) => x.repeated)).toHaveLength(1)
  await expect(
    labCoach(store, { ...access, identity: labProfiles[1] }, question, () => true),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    labCoach(store, access, '{"type":"status","familyId":"otra"}', () => true),
  ).rejects.toMatchObject({ status: 400 })
  expect(await usage()).toMatchObject({
    global: { spent: 100, limit: 2000 },
    family: { spent: 100, limit: 1000 },
  })
})

it('si se cierra la sesión durante la consulta no persiste ningún cargo', async () => {
  const { store, usage } = await setup()
  let checks = 0
  await expect(labCoach(store, access, question, () => ++checks < 3)).rejects.toMatchObject({
    status: 401,
  })
  expect(await usage()).toMatchObject({ global: { spent: 0 }, family: { spent: 0 } })
})

it('revalida la pertenencia al grupo antes de autorizar la transacción', async () => {
  const { store, familyId, usage } = await setup()
  let runs = 0
  const changed: Store = {
    run: async (fn) => {
      if (++runs === 2)
        await store.run(async (tx) => {
          const key = familyKey(familyId)
          const family = await tx.get<Family>(key)
          tx.put(key, { ...family, members: [] })
        })
      return store.run(fn)
    },
  }
  await expect(labCoach(changed, access, question, () => true)).rejects.toMatchObject({
    status: 403,
  })
  expect(await usage()).toMatchObject({ global: { spent: 0 }, family: { spent: 0 } })
})
