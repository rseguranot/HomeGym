import { describe, expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { Identity } from '../../src/contracts/accounts'
import { example } from '../domain/example'

const owner = { sub: 'duena', name: 'Eva', email: 'eva@example.test' }
const teen = { sub: 'miembro', name: 'Luis', email: 'luis@example.test' }
const now = Date.parse('2026-12-15T06:00:00-04:00')
const initial = { revision: 0, preferences: { workout: true, mealTimes: {} } }
const adult = {
  workout: false, weekly: false, weight: true, measures: true, photos: true,
  mealTimes: {
    Desayuno: '00:00', 'Merienda de la mañana': '10:15', Almuerzo: '12:30',
    'Merienda de la tarde': '16:20', Cena: '23:59',
  },
}
const dinner = { workout: true, weekly: true, mealTimes: { Cena: '19:00' } }
const save = (revision: number, preferences: unknown) => ({ type: 'saveReminders', revision, preferences })

async function setup() {
  const store = memoryStore()
  async function send(identity: Identity, body: unknown) {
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
  await send(owner, { type: 'createFamily', name: 'Caobas', household: 'Casa' })
  const invite = await send(owner, { type: 'invite', role: 'member', email: teen.email })
  await send(teen, { type: 'acceptInvite', token: invite.invitationToken, age: 16 })
  await activate(owner, example.age)
  const member = await activate(teen, 16)
  const read = async (who: Identity) => (await send(who, { type: 'readReminders' })).reminders
  const download = async (who: Identity) => (await send(who, { type: 'export' })).exported
  return { send, read, download, memberId: member.snapshot!.profile.id }
}

describe('Recordatorios privados de la cuenta', () => {
  it('guarda el silencio en la cuenta del titular y rechaza intervalos incoherentes', async () => {
    const { send, read, download } = await setup()
    const quietHours = { start: '22:00', end: '07:00' }
    const preferences = { ...dinner, quietHours }
    const board = await send(owner, { type: 'familyBoard' })
    await send(teen, save(0, preferences))
    expect(await read(teen)).toEqual({ revision: 1, preferences })
    expect(await read(owner)).toEqual(initial)
    expect(await download(teen)).toHaveProperty('reminders.preferences.quietHours', quietHours)
    expect(await send(owner, { type: 'familyBoard' })).toEqual(board)
    for (const invalid of [{ start: '23:59' }, { start: '24:00', end: '07:00' },
      { start: '07:00', end: '07:00' }, { ...quietHours, profileId: 'otro' }]) {
      await expect(send(teen, save(1, { ...dinner, quietHours: invalid }))).rejects.toMatchObject({ status: 400 })
    }
    expect(await read(teen)).toEqual({ revision: 1, preferences })
    await send(teen, save(1, dinner))
    expect(await read(teen)).toEqual({ revision: 2, preferences: dinner })
  })

  it('guarda los cinco turnos por titular y solo exporta preferencias guardadas', async () => {
    const { send, read, download } = await setup()
    const board = await send(owner, { type: 'familyBoard' })
    expect(await read(owner)).toEqual(initial)
    expect(await download(owner)).not.toHaveProperty('reminders')
    const first = { revision: 1, preferences: adult }
    const second = { revision: 1, preferences: dinner }
    expect((await send(owner, save(0, adult))).reminders).toEqual(first)
    expect(await read(teen)).toEqual(initial)
    expect(await download(teen)).not.toHaveProperty('reminders')
    expect((await send(teen, save(0, dinner))).reminders).toEqual(second)
    expect(await read(owner)).toEqual(first)
    expect(await read(teen)).toEqual(second)
    expect(await download(owner)).toHaveProperty('reminders', first)
    expect(await download(teen)).toHaveProperty('reminders', second)
    expect(await send(owner, { type: 'familyBoard' })).toEqual(board)
  })

  it('rechaza una revisión vencida y permite apagar el aviso de fotos con la revisión vigente', async () => {
    const { send, read, download } = await setup()
    await send(owner, save(0, adult))
    await expect(send(owner, save(0, dinner))).rejects.toMatchObject({ status: 409 })
    expect(await read(owner)).toEqual({ revision: 1, preferences: adult })
    const preferences = { ...dinner, photos: false }
    const updated = { revision: 2, preferences }
    expect((await send(owner, save(1, preferences))).reminders).toEqual(updated)
    expect(await read(owner)).toEqual(updated)
    expect(await download(owner)).toHaveProperty('reminders', updated)
  })

  it('rechaza horarios, turnos y valores de fotos inválidos sin sobrescribir los avisos vigentes', async () => {
    const { send, read } = await setup()
    await send(owner, save(0, dinner))
    for (const invalid of [{ Cena: '24:00' }, { Cena: '19:60' }, { Desayuno: '8:00' }, { Otro: '08:00' }]) {
      const mealTimes = { ...dinner.mealTimes, ...invalid }
      await expect(send(owner, save(1, { ...dinner, mealTimes }))).rejects.toMatchObject({ status: 400 })
    }
    await expect(send(owner, save(1, { ...dinner, photos: 'true' }))).rejects.toMatchObject({ status: 400 })
    await expect(send(owner, save(1, { ...dinner, photos: null }))).rejects.toMatchObject({ status: 400 })
    expect(await read(owner)).toEqual({ revision: 1, preferences: dinner })
  })

  it('rechaza el permiso local de Android y la inyección de perfil en lecturas o escrituras', async () => {
    const { send, read, download, memberId } = await setup()
    for (const cmd of [
      { type: 'readReminders', profileId: memberId },
      { ...save(0, dinner), profileId: memberId },
      save(0, { ...dinner, photos: true, profileId: memberId }),
      save(0, { ...dinner, background: true }),
      save(0, { ...dinner, background: false }),
    ]) {
      await expect(send(owner, cmd)).rejects.toMatchObject({ status: 400 })
    }
    expect(await read(owner)).toEqual(initial)
    expect(await read(teen)).toEqual(initial)
    expect(await download(owner)).not.toHaveProperty('reminders')
  })

  it.each(['weight', 'measures', 'photos'])('impide que un adolescente active %s y conserva sus otros avisos', async field => {
    const { send, read, download } = await setup()
    await send(teen, save(0, dinner))
    await expect(send(teen, save(1, { ...dinner, [field]: true }))).rejects.toMatchObject({ status: 403 })
    const saved = { revision: 1, preferences: dinner }
    expect(await read(teen)).toEqual(saved)
    expect(await download(teen)).toHaveProperty('reminders', saved)
  })

  it('permite guardar otros avisos con el aviso de fotos desactivado en un perfil adolescente', async () => {
    const { send, read } = await setup()
    const preferences = { ...dinner, photos: false }
    await send(teen, save(0, preferences))
    expect(await read(teen)).toEqual({ revision: 1, preferences })
  })
})
