import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { Identity } from '../../src/contracts/accounts'
import type { JournalDay } from '../../src/progress/journal'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const teen = { sub: 'miembro', name: 'Pablo', email: 'pablo@example.test' }
const midnight = Date.parse('2027-02-01T00:00:00-04:00')
const day: JournalDay = {
  date: '2027-01-31', weight: { value: 154.5, unit: 'lb' }, measures: { waist: 82, arms: 31 },
}
const other: JournalDay = { date: day.date, measures: { legs: 48 } }
const empty = { revision: 0, records: [] }
const save = (revision: number, day: JournalDay, originalDate?: string) =>
  ({ type: 'saveJournal', revision, day, originalDate })
const remove = (revision: number, date: string) => ({ type: 'removeJournal', revision, date })

async function setup() {
  const store = memoryStore()
  async function send(identity: Identity, body: unknown, now = midnight - 1) {
    const cmd = parseCommand(JSON.stringify(body))
    return store.run(tx => execute(tx, { identity, ownerSub: owner.sub, allowTeens: true, now }, cmd))
  }
  async function activate(identity: Identity, age: number) {
    const draft = await send(identity, {
      type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: { ...example, age } },
    })
    return (await send(identity, {
      type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
    })).view
  }
  async function join() {
    const invite = await send(owner, { type: 'invite', role: 'member', email: teen.email })
    await send(teen, { type: 'acceptInvite', token: invite.invitationToken, age: 16 })
    return activate(teen, 16)
  }
  await send(owner, { type: 'createFamily', name: 'Ceibas', household: 'Casa' })
  const adult = await activate(owner, example.age)
  const member = await join()
  const read = async (who: Identity) => (await send(who, { type: 'readJournal' })).journal
  const download = async (who: Identity) => (await send(who, { type: 'export' })).exported
  const board = () => store.run(tx => tx.get('board:' + adult.family!.id))
  return { send, read, download, board, join, store, memberId: member.snapshot!.profile.id }
}

describe('Bitácora privada de cada cuenta', () => {
  it('guarda y exporta la unidad de cada cuenta sin convertir los registros ni cambiar el plan', async () => {
    const { send, download, board } = await setup()
    const { view, journal } = await send(owner, save(0, day))
    const shared = await send(teen, { type: 'familyBoard' })
    const stored = await board()
    expect(view.weightUnit ?? 'lb').toBe('lb')
    expect(await download(owner)).not.toHaveProperty('weightUnit')

    async function choose(unit: 'kg' | 'lb') {
      const saved = await send(owner, { type: 'setWeightUnit', unit })
      expect(saved.view.weightUnit).toBe(unit)
      const reopened = await send(owner, { type: 'readJournal' })
      expect(reopened.view).toEqual({ ...view, weightUnit: unit })
      expect(reopened.journal).toEqual(journal)
      expect(await download(owner)).toMatchObject({ weightUnit: unit, journal, snapshot: view.snapshot })
    }

    await choose('kg')
    expect(await send(teen, { type: 'familyBoard' })).toEqual(shared)
    expect(await download(teen)).not.toHaveProperty('weightUnit')
    await send(teen, { type: 'setWeightUnit', unit: 'kg' })
    await choose('lb')
    expect((await send(teen, { type: 'view' })).view.weightUnit).toBe('kg')
    expect(await download(teen)).toHaveProperty('weightUnit', 'kg')
    expect(await board()).toEqual(stored)
  })

  it('rechaza unidades distintas de kg y lb y el intento de elegir el perfil de otra persona', async () => {
    const { send, memberId, download } = await setup()
    for (const fields of [{ unit: 'kg', profileId: memberId }, { unit: 'oz' }, { unit: 'lbs' }, { unit: 'KG' }]) {
      await expect(send(owner, { type: 'setWeightUnit', ...fields })).rejects.toMatchObject({ status: 400 })
    }
    expect(await download(owner)).not.toHaveProperty('weightUnit')
    expect(await download(teen)).not.toHaveProperty('weightUnit')
  })

  it('aísla bitácoras y exportaciones y proyecta únicamente el peso adulto en el tablón', async () => {
    const { send, read, download, board } = await setup()
    const before = await send(owner, { type: 'familyBoard' })
    const stored = await board()
    const personal = { revision: 1, records: [{ ...day, adult: true }] }
    const privateTeen = { revision: 1, records: [{ ...other, adult: false }] }
    expect((await send(owner, save(0, day))).journal).toEqual(personal)
    expect(await read(teen)).toEqual(empty)
    expect(await download(teen)).not.toHaveProperty('journal')
    expect((await send(teen, save(0, other))).journal).toEqual(privateTeen)
    expect(await read(owner)).toEqual(personal)
    expect(await read(teen)).toEqual(privateTeen)
    expect(await download(owner)).toHaveProperty('journal', personal)
    expect(await download(teen)).toHaveProperty('journal', privateTeen)
    const shared = await send(teen, { type: 'familyBoard' })
    expect(shared.board).toEqual({ ...before.board, members: before.board!.members.map(row => row.name === owner.name
      ? { ...row, weight: { ...row.weight, initial: { date: day.date, value: 154.5 }, current: { date: day.date, value: 154.5 } } }
      : row) })
    expect(JSON.stringify(shared.board)).not.toMatch(/waist|arms|legs|adultObservedOn/)
    expect(await board()).toEqual(stored)
  })

  it('rechaza que el cliente elija otro perfil o declare adulto un registro adolescente', async () => {
    const { send, read, memberId } = await setup()
    for (const command of [{ type: 'readJournal' }, save(0, day), remove(0, day.date)]) {
      await expect(send(owner, { ...command, profileId: memberId })).rejects.toMatchObject({ status: 400 })
    }
    await expect(send(teen, { ...save(0, other), day: { ...other, adult: true } }))
      .rejects.toMatchObject({ status: 400 })
    expect(await read(teen)).toEqual(empty)
  })

  it('corrige fecha y medidas, rechaza revisiones obsoletas y borra solo el día indicado', async () => {
    const { send, read, download } = await setup()
    const first = { ...day, date: '2027-01-28' }
    const edit: JournalDay = { date: '2027-01-30', weight: { unit: 'kg', value: 71 }, measures: { waist: 80 } }
    await send(owner, save(0, first))
    await send(owner, save(1, day))
    const edited = await send(owner, save(2, edit, first.date))
    expect(edited.journal).toEqual({ revision: 3, records: [{ ...edit, adult: true }, { ...day, adult: true }] })
    await expect(send(owner, save(2, first))).rejects.toMatchObject({ status: 409 })
    await expect(send(owner, remove(2, day.date))).rejects.toMatchObject({ status: 409 })
    expect(await read(owner)).toEqual(edited.journal)
    expect((await send(owner, remove(3, edit.date))).journal)
      .toEqual({ revision: 4, records: [{ ...day, adult: true }] })
    await send(owner, remove(4, day.date))
    expect(await read(owner)).toEqual({ revision: 5, records: [] })
    expect(await download(owner)).not.toHaveProperty('journal')
  })

  it('admite el primero de febrero solo al llegar la medianoche de Santo Domingo', async () => {
    const { send, read } = await setup()
    const tomorrow = { ...day, date: '2027-02-01' }
    await expect(send(owner, save(0, tomorrow), midnight - 1)).rejects.toMatchObject({ status: 400 })
    expect(await read(owner)).toEqual(empty)
    expect((await send(owner, save(0, tomorrow), midnight)).journal)
      .toEqual({ revision: 1, records: [{ ...tomorrow, adult: true }] })
  })

  it.each(['activa', 'inactiva'])('purga solo la bitácora propia al eliminar la cuenta %s', async status => {
    const { send, read, download, memberId, join, store } = await setup()
    const stored = () => store.run(tx => tx.get('journal:' + memberId))
    const personal = (await send(owner, save(0, day))).journal
    const saved = (await send(teen, save(0, other))).journal
    if (status === 'inactiva') {
      await send(teen, { type: 'leave', confirm: true })
      await expect(read(teen)).rejects.toMatchObject({ status: 403 })
    }
    expect(await download(teen)).toHaveProperty('journal', saved)
    expect(await stored()).toEqual(saved)
    expect((await send(teen, { type: 'delete', confirm: true })).deletedProfileId).toBe(memberId)
    expect(await stored()).toBeUndefined()
    await expect(read(teen)).rejects.toMatchObject({ status: 403 })
    await expect(download(teen)).rejects.toMatchObject({ status: 403 })
    expect((await join()).snapshot!.profile.id).not.toBe(memberId)
    expect(await read(teen)).toEqual(empty)
    expect(await read(owner)).toEqual(personal)
  })
})
