import type { AccountResult, DiaryCommand } from '../contracts/accounts'
import type { FoodDiary } from '../food/diary'
import { diaryStore } from '../food/diary-store'

export type DiarySend = (cmd: DiaryCommand) => Promise<AccountResult>

// Separar la caché de los registros anteriores que solo se guardaron en este equipo.
// Estos últimos siguen disponibles en la descarga y nunca se suben automáticamente.
export const cacheKey = (id: string) => 'account-diary:' + id

function scoped(diary: FoodDiary, profileId: string): FoodDiary {
  return { ...diary, profileId, entries: diary.entries.map(entry => ({ ...entry, profileId })) }
}

export async function accountDiary(id: string, send: DiarySend, check: () => void) {
  const local = await diaryStore.read(cacheKey(id))
  check()
  async function request(command: DiaryCommand) {
    check()
    const { diary, view } = await send(command)
    check()
    if (view.status !== 'active' || view.snapshot?.profile.id !== id || diary?.profileId !== id ||
        diary.entries.some(entry => entry.profileId !== id)) throw new Error('Vuelve a entrar con tu cuenta.')
    return diary
  }
  let remote: FoodDiary
  try {
    remote = await request({ type: 'readDiary' })
  } catch (error) {
    check()
    if (!(error instanceof TypeError) && !(error instanceof DOMException && error.name === 'TimeoutError')) throw error
    return { diary: scoped(local, id), write: async () => {
      throw new Error('Vuelve a conectarte y actualiza la página antes de cambiar el diario.')
    }, offline: true }
  }
  await diaryStore.reconcile(local, scoped(remote, local.profileId))
  check()
  return { diary: remote, write: request, offline: false }
}
