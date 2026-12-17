import { gzipSync, gunzipSync } from 'node:zlib'
import type { AccountView, DiaryCommand } from '../../src/contracts/accounts'
import { confirmMeal, emptyDiary, removeMeal, type FoodDiary } from '../../src/food/diary'
import { Denied, type Tx } from '../port'

const key = (id: string) => 'diary:' + id
const limit = 1536 * 1024
const conflict = () => new Denied('El diario cambió en otro equipo. Actualiza la página y revisa la comida.', 409)

// Una sola clave para que la baja y la exportación no dependan del número de platos.
export async function loadDiary(tx: Tx, id: string): Promise<FoodDiary> {
  const data = await tx.get<string>(key(id))
  if (data === undefined) return emptyDiary(id)
  const diary: FoodDiary = JSON.parse(gunzipSync(Buffer.from(data, 'base64'), { maxOutputLength: limit }).toString())
  if (diary.profileId !== id || diary.entries.some(entry => entry.profileId !== id)) throw conflict()
  return diary
}

export function eraseDiary(tx: Tx, id: string) {
  tx.remove(key(id))
}

export async function accountDiary(tx: Tx, view: AccountView, cmd: DiaryCommand): Promise<FoodDiary> {
  const id = view.snapshot?.profile.id
  const member = view.family?.members.find(m => m.id === id)
  const answers = view.snapshot?.answers
  if (!id || view.status !== 'active' || !member || !view.snapshot?.active || !answers?.diet || !answers.allergies)
    throw new Denied('Acepta tu plan antes de usar el diario.')
  const current = await loadDiary(tx, id)
  if (cmd.type === 'readDiary') return current
  if (cmd.revision > current.revision) throw conflict()
  let next: FoodDiary
  if (cmd.type === 'removeMeal') {
    next = removeMeal(current, id, cmd.mealId)
    if (next !== current && cmd.revision !== current.revision) throw conflict()
  } else {
    const profile = { id, householdId: member.householdId, diet: answers.diet, allergies: answers.allergies,
      intolerances: answers.dislikedFoods, portions: cmd.meal.portions }
    try {
      next = confirmMeal(current, profile, {
        draft: { ...cmd.meal, profileId: id }, mode: cmd.mode, issues: [], revision: cmd.revision,
      }, cmd.confirmed)
    } catch {
      if (cmd.revision !== current.revision) throw conflict()
      throw new Denied('Revisa el plato, los ingredientes y las restricciones de tu perfil.', 400)
    }
  }
  if (next === current) return current
  const raw = Buffer.from(JSON.stringify(next))
  const compressed = gzipSync(raw).toString('base64')
  if (raw.length > limit || compressed.length > 320 * 1024)
    throw new Denied('El diario alcanzó su límite de almacenamiento.', 413)
  tx.put(key(id), compressed)
  return next
}
