import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { AccountRejection, type AccountView, type DiaryCommand } from '../../src/contracts/accounts'
import { accountDiary, cacheKey } from '../../src/integration/account-diary'
import { deleteFoodProfile } from '../../src/integration/food'
import { diaryStore } from '../../src/food/diary-store'
import type { FoodDiary } from '../../src/food/diary'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => vi.unstubAllGlobals())

const profile = { id: 'test', name: 'Eva', email: 'eva@example.test' }
const view: AccountView = { status: 'active', email: profile.email, name: profile.name,
  snapshot: { profile, answers: {}, revision: 1, step: 0 } }
const diary: FoodDiary = { profileId: profile.id, revision: 5, entries: [{
  id: 'comida', profileId: profile.id, date: '2026-12-28', slot: 'Desayuno', source: 'text',
  title: 'Huevo hervido', ingredientsVerified: true, portions: 1, estimatedKcal: 80,
  ingredients: [{ ingredient: 'huevo', quantity: 1, unit: 'unidad' }],
}] }
const check = () => {}
const offline = async () => { throw new TypeError('sin conexión') }

it('conserva una copia aislada para consulta sin conexión y la purga con el perfil', async () => {
  const saved = await accountDiary(profile.id, async () => ({ view, diary }), check)
  expect(saved.diary).toEqual(diary)
  expect((await diaryStore.read(profile.id)).entries).toEqual([])
  const cached = await accountDiary(profile.id, offline, check)
  expect(cached.offline).toBe(true)
  expect(cached.diary.entries).toEqual(diary.entries)
  await expect(cached.write({ type: 'removeMeal', revision: 1, mealId: 'comida' })).rejects.toThrow('conectarte')
  await deleteFoodProfile(profile.id)
  expect((await diaryStore.read(cacheKey(profile.id))).entries).toEqual([])
})

it('rechaza sesión vencida, revocación o datos de terceros sin sustituirlos por la copia', async () => {
  await accountDiary(profile.id, async () => ({ view, diary }), check)
  for (const status of [401, 403]) {
    await expect(accountDiary(profile.id, async () => { throw new AccountRejection(status, 'vencida') }, check))
      .rejects.toMatchObject({ status })
  }
  const foreign = { ...diary, entries: [{ ...diary.entries[0], profileId: 'otro' }] }
  await expect(accountDiary(profile.id, async () => ({ view, diary: foreign }), check)).rejects.toThrow('cuenta')
  await expect(accountDiary(profile.id, async () => ({ view: { ...view, status: 'inactive' }, diary }), check))
    .rejects.toThrow('cuenta')
})

it('una baja mientras se espera la respuesta impide reponer datos locales', async () => {
  await expect(accountDiary(profile.id, async () => {
    await deleteFoodProfile(profile.id)
    return { view, diary }
  }, check)).rejects.toThrow('cambió')
  expect((await diaryStore.read(cacheKey(profile.id))).entries).toEqual([])
})

it('una respuesta tardía conserva la corrección y su revisión del servidor', async () => {
  const newer = { ...diary, revision: 9, entries: [{ ...diary.entries[0], title: 'Huevo con tomate' }] }
  await accountDiary(profile.id, async () => ({ view, diary }), check)
  const late = await accountDiary(profile.id, async () => {
    await accountDiary(profile.id, async () => ({ view, diary: newer }), check)
    return { view, diary }
  }, check)
  expect(late.diary).toEqual(newer)
  expect((await accountDiary(profile.id, offline, check)).diary).toEqual(newer)
  expect((await accountDiary(profile.id, async () => ({ view, diary }), check)).diary).toEqual(newer)
})

it('una lectura anterior a la baja se descarta aunque otra pestaña haya vuelto a cargar la copia', async () => {
  await accountDiary(profile.id, async () => ({ view, diary }), check)
  const empty = { ...diary, revision: diary.revision + 1, entries: [] }
  await expect(accountDiary(profile.id, async () => {
    await deleteFoodProfile(profile.id)
    await accountDiary(profile.id, async () => ({ view, diary: empty }), check)
    return { view, diary }
  }, check)).rejects.toThrow('cambió')
  expect((await accountDiary(profile.id, offline, check)).diary).toEqual(empty)
})

it('consulta una copia antigua sin red y adopta la revisión del servidor al reconectar', async () => {
  const id = cacheKey(profile.id)
  const previous = await diaryStore.read(id)
  await diaryStore.reconcile(previous, { ...diary, profileId: id,
    entries: diary.entries.map(entry => ({ ...entry, profileId: id })) })
  expect((await accountDiary(profile.id, offline, check)).diary.entries).toEqual(diary.entries)
  expect((await accountDiary(profile.id, async () => ({ view, diary }), check)).diary).toEqual(diary)
  expect((await accountDiary(profile.id, offline, check)).diary).toEqual(diary)
})

it('no muestra la copia de una cuenta dada de baja mientras falla la conexión', async () => {
  await accountDiary(profile.id, async () => ({ view, diary }), check)
  await expect(accountDiary(profile.id, async () => {
    await deleteFoodProfile(profile.id)
    return offline()
  }, check)).rejects.toThrow('cambió')
  expect((await accountDiary(profile.id, offline, check)).diary.entries).toEqual([])
})

it.each(['edit', 'remove'] as const)('verifica el efecto de %s si el servidor guardó y se perdió la respuesta', async mode => {
  const { profileId: _, ...meal } = diary.entries[0]
  const corrected = { ...meal, estimatedKcal: 95 }
  const saved = { ...diary, revision: diary.revision + 1, entries: mode === 'edit'
    ? [{ ...corrected, profileId: profile.id }] : [] }
  let server = diary
  const send = vi.fn(async (command: DiaryCommand) => {
    if (command.type === 'readDiary') return { view, diary: server }
    server = saved
    throw new DOMException('Respuesta perdida', 'TimeoutError')
  })
  const channel = await accountDiary(profile.id, send, check)
  const mutation: DiaryCommand = mode === 'edit'
    ? { type: 'saveMeal', revision: diary.revision, mode, confirmed: true, meal: corrected }
    : { type: 'removeMeal', revision: diary.revision, mealId: meal.id }
  expect(await channel.write(mutation)).toEqual(saved)
  expect(send.mock.calls.map(([command]) => command.type)).toEqual(['readDiary', mutation.type, 'readDiary'])
  expect((await accountDiary(profile.id, offline, check)).diary).toEqual(saved)
})

it('conserva una confirmación pendiente si el servidor devuelve una corrección distinta', async () => {
  const { profileId: _, ...meal } = diary.entries[0]
  let server = diary
  const send = vi.fn(async (command: DiaryCommand) => {
    if (command.type === 'readDiary') return { view, diary: server }
    server = { ...diary, revision: diary.revision + 1, entries: [{ ...diary.entries[0], estimatedKcal: 90 }] }
    throw new TypeError('Respuesta perdida')
  })
  const channel = await accountDiary(profile.id, send, check)
  await expect(channel.write({ type: 'saveMeal', revision: diary.revision, mode: 'edit', confirmed: true,
    meal: { ...meal, estimatedKcal: 95 } })).rejects.toThrow('No se pudo verificar')
  expect(send.mock.calls.map(([command]) => command.type)).toEqual(['readDiary', 'saveMeal', 'readDiary'])
  expect((await accountDiary(profile.id, offline, check)).diary).toEqual(server)
})

it('respeta la pérdida de acceso al verificar una respuesta perdida', async () => {
  const denied = new AccountRejection(403, 'El diario ya no está disponible.')
  const send = vi.fn(async (_: DiaryCommand) => ({ view, diary }))
    .mockResolvedValueOnce({ view, diary })
    .mockRejectedValueOnce(new TypeError('Respuesta perdida'))
    .mockRejectedValueOnce(denied)
  const channel = await accountDiary(profile.id, send, check)
  await expect(channel.write({ type: 'removeMeal', revision: diary.revision, mealId: diary.entries[0].id })).rejects.toBe(denied)
  expect(send.mock.calls.map(([command]) => command.type)).toEqual(['readDiary', 'removeMeal', 'readDiary'])
})
