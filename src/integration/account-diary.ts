import type { AccountResult, DiaryCommand } from '../contracts/accounts'
import { sameMeal, type FoodDiary } from '../food/diary'
import { diaryStore } from '../food/diary-store'

export type DiarySend = (cmd: DiaryCommand) => Promise<AccountResult>
type DiaryWrite = Exclude<DiaryCommand, { type: 'readDiary' }>

// Separar la caché de los registros anteriores que solo se guardaron en este equipo.
// Estos últimos siguen disponibles en la descarga y nunca se suben automáticamente.
export const cacheKey = (id: string) => 'account-diary:' + id

function scoped(diary: FoodDiary, profileId: string): FoodDiary {
  return { ...diary, profileId, entries: diary.entries.map(entry => ({ ...entry, profileId })) }
}

function interrupted(error: unknown) {
  return error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
}

export class DiaryUnavailable extends Error {}
export class DiaryMismatch extends Error {}
const unverified = () => new DiaryMismatch('No se pudo verificar el cambio. Revisa el diario antes de volver a intentar.')

export async function accountDiary(id: string, send: DiarySend, check: () => void) {
  const key = cacheKey(id)
  const { generation } = await diaryStore.readAccountCopy(key)
  check()
  async function request(command: DiaryCommand) {
    check()
    const { diary, view } = await send(command)
    check()
    if (view.status !== 'active' || view.snapshot?.profile.id !== id || diary?.profileId !== id ||
        diary.entries.some(entry => entry.profileId !== id)) throw new Error('Vuelve a entrar con tu cuenta.')
    return diary
  }
  async function cache(remote: FoodDiary) {
    const current = await diaryStore.saveAccountCopy(scoped(remote, key), generation)
    check()
    return scoped(current, id)
  }
  async function write(command: DiaryWrite) {
    let receipt: FoodDiary
    try {
      receipt = await request(command)
    } catch (error) {
      if (!interrupted(error)) throw error
      // No repetir la mutación tras perder el acuse: comprobar primero el estado del titular.
      try {
        receipt = await request({ type: 'readDiary' })
      } catch (cause) {
        if (!interrupted(cause)) throw cause
        throw new DiaryUnavailable('No se pudo verificar el cambio. Revisa el diario antes de volver a intentar.')
      }
      const current = await cache(receipt)
      const mealId = command.type === 'saveMeal' ? command.meal.id : command.mealId
      const saved = current.entries.find(entry => entry.id === mealId)
      const verified = command.type === 'saveMeal' ? saved && sameMeal(saved, { ...command.meal, profileId: id }) : !saved
      if (!verified || current.revision < command.revision) throw unverified()
      return current
    }
    return cache(receipt)
  }
  let remote: FoodDiary
  try {
    remote = await request({ type: 'readDiary' })
  } catch (error) {
    check()
    if (!interrupted(error)) throw error
    const current = await diaryStore.readAccountCopy(key)
    check()
    if (current.generation !== generation) throw new Error('El diario cambió. Vuelve a abrirlo.')
    return { diary: scoped(current.diary, id), write: async () => {
      throw new Error('Vuelve a conectarte y actualiza la página antes de cambiar el diario.')
    }, offline: true }
  }
  return { diary: await cache(remote), write, offline: false }
}
