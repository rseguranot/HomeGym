import { AccountRejection, type DiaryCommand } from '../contracts/accounts'
import type { FoodProfile } from '../food/catalog'
import { confirmMeal, removeMeal, sameMeal, type ConfirmedMeal, type FoodDiary } from '../food/diary'
import { DiaryMismatch, DiaryUnavailable, type accountDiary } from './account-diary'
import { mealQueue, type readAccountFood } from './account-food'

type Save = Extract<DiaryCommand, { type: 'saveMeal' }>
type Scope = NonNullable<Save['foodScope']>
type Channel = Awaited<ReturnType<typeof accountDiary>>
type Menu = Awaited<ReturnType<typeof readAccountFood>>

export type PendingMeal = {
  key: string
  scope: Scope
  revision: number
  meal: ConfirmedMeal
  blocked?: boolean
  // Si se perdió un acuse hay que comprobar la cuenta antes de volver a editar.
  localOnly?: boolean
} & (
  | { mode?: 'add'; original?: never } // Las altas anteriores no guardaban el modo.
  | { mode: 'edit' | 'remove'; original: ConfirmedMeal }
)

function sameScope(a: Scope, b: Scope) {
  return a.householdId === b.householdId && a.monday === b.monday &&
    a.planRevision === b.planRevision && a.revision === b.revision
}

// Lista cerrada de datos. Nunca guardar una imagen, una grabación o campos de la sesión.
function copyMeal(entry: ConfirmedMeal): ConfirmedMeal {
  const { id, profileId, date, slot, source, title, portions, estimatedKcal, ingredientsVerified } = entry
  return { id, profileId, date, slot, source, title, portions, estimatedKcal, ingredientsVerified,
    ingredients: entry.ingredients.map(({ ingredient, quantity, unit }) => ({ ingredient, quantity, unit })) }
}

function matches(diary: FoodDiary, pending: PendingMeal) {
  const saved = diary.entries.find(entry => entry.id === pending.meal.id)
  if (pending.mode === 'remove') return !saved && diary.revision > pending.revision
  return !!saved && sameMeal(saved, pending.meal)
}

const newKey = () => crypto.getRandomValues(new Uint32Array(4)).join('-')
const changed = () => new Error('El diario cambió. Vuelve a abrirlo antes de confirmar la comida.')

// Los eventos de conexión y de foco pueden coincidir en una misma pestaña.
const flights = new Map<string, Promise<FoodDiary>>()

async function deliver(key: string, send: () => Promise<FoodDiary>) {
  const active = flights.get(key)
  if (active) return active
  const request = send()
  flights.set(key, request)
  try { return await request }
  finally { flights.delete(key) }
}

export async function pendingMeals(remote: Menu, channel: Channel, profile: FoodProfile, check: () => void) {
  const { scope, generation } = remote
  const id = profile.id
  const queued = (update?: Parameters<typeof mealQueue>[3]) => mealQueue(id, generation, check, update)
  const offline = remote.offline || channel.offline
  let diary = channel.diary
  const waiting: PendingMeal[] = []
  const conflicts: PendingMeal[] = []

  async function forget(key: string) {
    await queued(rows => rows.filter(row => row.key !== key))
  }

  async function block(item: PendingMeal) {
    if (!item.blocked && !conflicts.length) {
      await queued(rows => {
        const from = rows.findIndex(row => row.key === item.key)
        return rows.map((row, index) => from >= 0 && index >= from ? { ...row, blocked: true } : row)
      })
    }
    conflicts.push(item)
  }

  // Marcar antes de llamar a la red. Si se pierde el acuse o se cierra la app,
  // la copia podría existir en la cuenta y ya no es seguro retirarla solo aquí.
  async function markSending(item: PendingMeal) {
    await queued((rows, food) => {
      const first = rows[0]
      if (!sameScope(food, scope) || first?.key !== item.key || first.blocked ||
          first.revision !== item.revision) throw changed()
      return [{ ...first, localOnly: false }, ...rows.slice(1)]
    })
  }

  // Cada cambio reserva una revisión. Si falla uno, no adelantar los siguientes
  // ni reasignarles una revisión ajena.
  let defer = offline
  for (const item of await queued()) {
    if (matches(diary, item)) {
      if (!channel.offline) await forget(item.key)
      continue
    }
    const mode = item.mode ?? 'add'
    const previous = diary.entries.find(entry => entry.id === item.meal.id)
    const compatible = !item.blocked && !conflicts.length && sameScope(item.scope, scope) &&
      item.revision === diary.revision && (item.mode === 'edit' || item.mode === 'remove'
        ? previous && item.original && sameMeal(previous, item.original)
        : mode === 'add' && !previous && !item.original) &&
      remote.plan.menu?.days.some(day => day.date === item.meal.date)
    let projected: FoodDiary | undefined
    if (compatible) {
      try {
        projected = mode === 'remove'
          ? removeMeal(diary, id, item.meal.id)
          : confirmMeal(diary, profile, { mode, revision: item.revision,
              draft: copyMeal(item.meal), issues: [] }, true)
      } catch { /* Cambiaron los ingredientes o las restricciones. Exigir revisión. */ }
    }
    if (!projected) {
      await block(item)
      continue
    }
    if (!defer) {
      const { profileId, ...meal } = copyMeal(item.meal)
      if (profileId !== id) throw changed()
      try {
        check()
        const receipt = await deliver(JSON.stringify([id, generation, item.key]), async () => {
          await markSending(item)
          check()
          if (mode === 'remove') {
            return channel.write({ type: 'removeMeal', foodScope: scope, revision: item.revision, mealId: meal.id })
          }
          return channel.write({ type: 'saveMeal', mode, foodScope: scope,
            confirmed: true, revision: item.revision, meal })
        })
        check()
        if (receipt.profileId !== id || !matches(receipt, item)) throw new DiaryMismatch()
        diary = receipt
        await forget(item.key)
        continue
      } catch (error) {
        check()
        if (error instanceof DiaryUnavailable) {
          item.localOnly = false
          defer = true
        } else if (error instanceof DiaryMismatch ||
          (error instanceof AccountRejection && [400, 409, 413].includes(error.status))) {
          await block(item)
          // Un 409 durante el envío puede indicar que el otro equipo acaba de guardar.
          // Volver a leer tras marcar la secuencia impide repetir la escritura.
          return { diary, waiting, conflicts, enqueue, forget, amend, refresh: true }
        } else throw error
      }
    }
    diary = projected
    waiting.push(item)
  }

  function ensureCurrent(rows: PendingMeal[], food: Scope) {
    // Puede haberse cerrado la pestaña después de guardar el acuse en la caché
    // y antes de retirar su fila. Conservarla hasta poder verificarla en línea.
    const missing = rows.filter(row => !matches(channel.diary, row))
    if (!sameScope(food, scope) || missing.length !== waiting.length ||
        missing.some((row, i) => row.blocked || row.key !== waiting[i].key ||
          row.localOnly !== waiting[i].localOnly || row.revision !== waiting[i].revision)) throw changed()
  }

  async function amend(item: PendingMeal, action: 'remove' | 'undo' | ConfirmedMeal) {
    if (!waiting.includes(item) || !item.localOnly || item.blocked || conflicts.length ||
        (action === 'undo') !== (item.mode === 'remove') ||
        (typeof action === 'object' && (action.id !== item.meal.id || action.profileId !== id))) throw changed()
    await queued((rows, food) => {
      ensureCurrent(rows, food)
      const index = rows.findIndex(row => row.key === item.key)
      if (index < 0 || rows.slice(index).some(row => !row.localOnly)) throw changed()
      // Una corrección aún local conserva el original de la cuenta. Si se
      // deshace la eliminación, recuperar también esa corrección sin enviar.
      if (item.mode === 'edit' && action === 'remove') {
        rows[index] = { ...item, key: newKey(), mode: 'remove' }
        return rows
      }
      if (item.mode === 'remove' && action === 'undo' && !sameMeal(item.original, item.meal)) {
        rows[index] = { ...item, key: newKey(), mode: 'edit' }
        return rows
      }
      if (typeof action === 'object' && !(item.mode === 'edit' && sameMeal(item.original, action))) {
        rows[index] = { ...item, key: newKey(), meal: copyMeal(action) }
        return rows
      }
      // Al retirar un cambio local, liberar la revisión que tenía reservada.
      return [...rows.slice(0, index), ...rows.slice(index + 1).map(row => ({
        ...row, key: newKey(), revision: row.revision - 1,
      }))]
    })
  }

  async function enqueue(entry: ConfirmedMeal, mode: Save['mode'] | 'remove', localOnly: boolean) {
    const meal = copyMeal(entry)
    const key = newKey()
    const revision = diary.revision
    const original = channel.diary.entries.find(row => row.id === meal.id)
    if (meal.profileId !== id || conflicts.length) throw changed()
    const base = { key, revision, scope, meal, localOnly }
    let item: PendingMeal
    if (mode === 'add') {
      if (original) throw changed()
      item = { ...base, mode }
    } else {
      if (!original || (mode === 'remove' && !sameMeal(original, meal))) throw changed()
      item = { ...base, mode, original: copyMeal(original) }
    }
    await queued((rows, food) => {
      ensureCurrent(rows, food)
      if (rows.some(row => row.meal.id === meal.id && !matches(channel.diary, row))) throw changed()
      return [...rows, item]
    })
  }

  return { diary, waiting, conflicts, enqueue, forget, amend, refresh: false }
}
