import { openDB, type DBSchema } from 'idb'
import type { AccountFood, AccountResult, DiaryCommand, FoodCommand } from '../contracts/accounts'
import { activeAgenda, buildFoodPlan, carryMenu, type FoodSource } from './food-plan'
import type { PendingMeal } from './pending-meals'

export type FoodSend = (cmd: FoodCommand | DiaryCommand, signal?: AbortSignal) => Promise<AccountResult>
interface Cache extends DBSchema {
  plans: { key: string; value: {
    generation: number
    food?: AccountFood
    pending?: PendingMeal[]
    turn?: { token: string; until: number }
  } }
}
const database = () => openDB<Cache>('homegym-account-food', 1, {
  upgrade(db) { db.createObjectStore('plans') },
})
const stale = () => new Error('El menú cambió en otro equipo. Actualiza la página y vuelve a revisar.')
const disconnected = () => new Error('Vuelve a conectarte y recarga el menú antes de guardar.')

// El turno caduca si el proceso de la pestaña desaparece. No mantenemos
// una transacción abierta durante las solicitudes a la cuenta.
const turnMs = 5000
export async function withMealTurn<T>(id: string, signal: AbortSignal | undefined,
  check: () => void, run: (token: string) => Promise<T>) {
  const token = crypto.getRandomValues(new Uint32Array(4)).join('-')
  const db = await database()
  let generation: number | undefined
  async function update(action: 'take' | 'renew' | 'release') {
    const tx = db.transaction('plans', 'readwrite')
    const row = await tx.store.get(id)
    const now = Date.now()
    if (action === 'take') {
      check()
      if (row?.food?.profileId !== id) throw stale()
      generation ??= row.generation
      if (row.generation !== generation) throw stale()
      // No quedar bloqueados si el reloj del dispositivo retrocedió.
      if (row.turn && row.turn.until > now && row.turn.until <= now + turnMs) return false
    } else if (row?.turn?.token !== token) return false
    if (action === 'release') delete row.turn
    else row.turn = { token, until: now + turnMs }
    await tx.store.put(row, id)
    await tx.done
    return true
  }
  let timer: ReturnType<typeof setInterval> | undefined
  let released: Promise<boolean> | undefined
  function release() {
    clearInterval(timer)
    // Un cierre puede invalidar la conexión de IndexedDB. En ese caso caduca el turno.
    return released ??= update('release').catch(() => false)
  }
  try {
    while (!await update('take')) {
      await new Promise(resolve => setTimeout(resolve, 100))
      check()
    }
    signal?.addEventListener('abort', release, { once: true })
    check()
    timer = setInterval(() => {
      void update('renew').then(owned => { if (!owned) clearInterval(timer) }, () => clearInterval(timer))
    }, turnMs / 4)
    return await run(token)
  } finally {
    signal?.removeEventListener('abort', release)
    await release()
    db.close()
  }
}

// La cola comparte fila y generación con el menú privado. La baja elimina ambos
// en una sola transacción y una vista anterior no puede recrearlos.
export async function mealQueue(id: string, generation: number, check: () => void,
  update?: (pending: PendingMeal[], food: AccountFood) => PendingMeal[], token?: string) {
  const db = await database()
  try {
    const tx = db.transaction('plans', 'readwrite')
    const current = await tx.store.get(id)
    check()
    if (current?.generation !== generation || current.food?.profileId !== id ||
        (token && current.turn?.token !== token)) throw stale()
    const pending = current.pending ?? []
    if (pending.some(item => item.meal.profileId !== id ||
        ((item.mode === 'edit' || item.mode === 'remove') && item.original?.profileId !== id))) throw stale()
    const next = update ? update(pending, current.food) : pending
    if (update) await tx.store.put({ ...current, pending: next }, id)
    await tx.done
    check()
    return next
  } finally {
    db.close()
  }
}

/** Lectura sin sincronización para la descarga privada del titular. */
export async function readPendingMeals(id: string) {
  const db = await database()
  try {
    const row = await db.get('plans', id)
    if (row?.pending?.length && row.food?.profileId !== id) throw stale()
    return row?.pending ?? []
  } finally {
    db.close()
  }
}

export async function forgetAccountFood(id: string) {
  const db = await database()
  try {
    const tx = db.transaction('plans', 'readwrite')
    const row = await tx.store.get(id)
    await tx.store.put({ generation: (row?.generation ?? 0) + 1 }, id)
    await tx.done
  } finally {
    db.close()
  }
}

// Solo una copia por titular. La vista previa de la semana siguiente usa las reglas
// personales y nunca escribe sobre la configuración del plan vigente.
export async function readAccountFood(input: FoodSource, send: FoodSend, check: () => void, preview: boolean) {
  const agenda = activeAgenda(input)
  const { profileId, householdId, monday, revision: planRevision } = agenda
  function prepare(food: AccountFood) {
    if (food.profileId !== profileId || food.householdId !== householdId || food.stock.householdId !== householdId ||
        (!preview && (food.monday !== monday || food.planRevision !== planRevision))) throw stale()
    const settings = preview ? carryMenu(agenda, food.monday <= monday ? food.settings : undefined) : food.settings
    return { revision: food.revision, settings, stock: food.stock, plan: buildFoodPlan(input, settings, food.exclusions) }
  }
  const db = await database()
  try {
    const row = await db.get('plans', profileId)
    check()
    let food: AccountFood | undefined
    let offline = false
    try {
      const result = await send({ type: 'readFood' })
      if (result.view.status !== 'active' || result.view.snapshot?.profile.id !== profileId || !result.food)
        throw stale()
      food = result.food
    } catch (error) {
      if (!(error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError'))) throw error
      offline = true
      food = row?.food
    }
    check()
    if (!food) throw disconnected()
    let menu = prepare(food)
    if (!offline && !preview) {
      const tx = db.transaction('plans', 'readwrite')
      const current = await tx.store.get(profileId)
      check()
      if ((current?.generation ?? 0) !== (row?.generation ?? 0)) throw stale()
      if (current?.food && current.food.revision > food.revision) {
        menu = prepare(current.food)
      } else {
        await tx.store.put({ ...current, generation: row?.generation ?? 0, food }, profileId)
      }
      await tx.done
    }
    check()
    const { revision, plan, settings, stock } = menu
    const scope = { revision, householdId, monday, planRevision }
    async function write(command: Exclude<FoodCommand, { type: 'readFood' }>) {
      check()
      if (offline) throw disconnected()
      if (preview) throw stale()
      const result = await send(command)
      check()
      if (result.view.status !== 'active' || result.view.snapshot?.profile.id !== profileId ||
          result.food?.profileId !== profileId || result.food.householdId !== householdId) throw stale()
    }
    return { revision, plan, settings, inventory: { stock, revision }, scope, write, offline, generation: row?.generation ?? 0 }
  } finally {
    db.close()
  }
}
