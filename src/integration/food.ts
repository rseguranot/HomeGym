import { openDB, type DBSchema } from 'idb'
import {
  dishAlternatives,
  foodDay,
  plannedDraft,
  reviewMeal,
  shoppingList,
  profileMenu,
  menuWeek,
  type Exclusion,
  type Menu,
  type MealDraft,
  type MealReview,
  type Stock,
} from '../food'
import { forgetAccountFood, readAccountFood, readPendingMeals, withMealTurn, type FoodSend } from './account-food'
import { accountDiary, cacheKey, DiaryUnavailable } from './account-diary'
import { pendingMeals, type PendingMeal } from './pending-meals'
import { confirmMeal, type ConfirmedMeal } from '../food/diary'
import { diaryStore } from '../food/diary-store'
import { stockStore } from '../food/stock-store'
import { explainMeal, type IntakeContext } from './food-query'
import { watchAccountRevision } from './account-scope'
import {
  activeAgenda,
  buildFoodPlan,
  carryMenu,
  editFoodPlan,
  type MenuSettings,
  type FoodSource,
  type FoodChange,
} from './food-plan'

export type { FoodChange, FoodSource } from './food-plan'

interface Preferences {
  revision: number
  exclusions: readonly Exclusion[]
}
type PlanKey = [string, string, string, number]
interface MenuDB extends DBSchema {
  profiles: { key: string; value: Preferences }
  menus: { key: PlanKey; value: MenuSettings }
}
function database() {
  return openDB<MenuDB>('homegym-meal-plans', 1, {
    upgrade(db) {
      db.createObjectStore('profiles')
      db.createObjectStore('menus')
    },
  })
}

export function foodKey(source: FoodSource): PlanKey {
  const { profileId, householdId, monday, revision } = activeAgenda(source)
  return [profileId, householdId, monday, revision]
}

async function menuFor(source: FoodSource, change?: { revision: number; action: FoodChange }) {
  const agenda = activeAgenda(source)
  const row: PlanKey = [agenda.profileId, agenda.householdId, agenda.monday, agenda.revision]
  const db = await database()
  try {
    const tx = change
      ? db.transaction(['profiles', 'menus'], 'readwrite')
      : db.transaction(['profiles', 'menus'], 'readonly')
    try {
      const profiles = tx.objectStore('profiles')
      const menus = tx.objectStore('menus')
      const profile = (await profiles.get(agenda.profileId)) ?? { revision: 0, exclusions: [] }
      let settings = await menus.get(row)
      if (!settings) {
        const earlier = await menus.openCursor(IDBKeyRange.bound(
          [agenda.profileId, agenda.householdId, ''], [agenda.profileId, agenda.householdId, agenda.monday],
        ), 'prev')
        settings = carryMenu(agenda, earlier?.value)
      }
      if (!change) {
        await tx.done
        return {
          revision: profile.revision,
          settings,
          plan: buildFoodPlan(source, settings, profile.exclusions),
        }
      }
      if (change.revision !== profile.revision)
        throw new Error('El menú cambió. Vuelve a cargarlo antes de guardar.')
      const edited = editFoodPlan(source, settings, profile.exclusions, change.action)
      const revision = profile.revision + 1
      if (tx.mode !== 'readwrite') throw new Error('No se pudo guardar el menú.')
      await tx.objectStore('menus').put(edited.settings, row)
      await tx
        .objectStore('profiles')
        .put({ revision, exclusions: edited.exclusions }, agenda.profileId)
      await tx.done
      return { revision, plan: edited.plan, settings: edited.settings }
    } catch (error) {
      try {
        tx.abort()
      } catch {
        /* transacción finalizada */
      }
      await tx.done.catch(() => {})
      throw error
    }
  } finally {
    db.close()
  }
}

async function forgetMenu(id: string) {
  if (!id.trim()) throw new Error('Falta el perfil.')
  const db = await database()
  try {
    const tx = db.transaction(['profiles', 'menus'], 'readwrite')
    const profiles = tx.objectStore('profiles')
    const revision = (await profiles.get(id))?.revision ?? 0
    await tx.objectStore('menus').delete(IDBKeyRange.bound([id], [id, []], false, true))
    await profiles.put({ revision: revision + 1, exclusions: [] }, id)
    await tx.done
  } finally {
    db.close()
  }
}

export async function deleteFoodProfile(id: string) {
  await Promise.all([forgetAccountFood(id), forgetMenu(id), diaryStore.deleteProfile(id), diaryStore.deleteProfile(cacheKey(id)), stockStore.deleteProfile(id)])
}

function projectedStock(menu: Menu, stock: Stock, nextMonday: string): Stock {
  const prior = { ...menu, days: menu.days.filter(day => day.date < nextMonday) }
  return { householdId: menu.householdId, pantry: shoppingList(prior, stock).leftovers }
}

export interface FoodActivity {
  readonly signal: AbortSignal
  whenVisible(): Promise<void>
}

/** El contexto de la pantalla se deriva de la sesión. Nunca importar IDs del formulario. */
export async function loadFood(source: FoodSource, send?: FoodSend, preview = false, activity?: FoodActivity) {
  const input = structuredClone(source)
  const [id, householdId] = foodKey(input)
  const checkSession = input.mode === 'account' ? watchAccountRevision(id) : () => {}
  // La señal solo pertenece a esta carga. La vista publicada sigue disponible
  // para consultar y terminar una edición mientras se abre la siguiente.
  let signal = activity?.signal
  function check() {
    signal?.throwIfAborted()
    checkSession()
  }
  const remoteSend = input.mode === 'account' ? send : undefined
  async function read(token?: string) {
    check()
    if (!remoteSend) {
      const diary = await diaryStore.read(id)
      return { remote: undefined, channel: { diary, offline: false, write: undefined }, queue: undefined }
    }
    // Al suspender la pantalla se cancelan las lecturas. Una escritura que
    // llegó a salir puede devolver su acuse, pero no iniciar el siguiente envío.
    const scoped: FoodSend = signal ? async command => {
      if (!signal || (command.type !== 'readFood' && command.type !== 'readDiary')) return remoteSend(command)
      check()
      try { return await remoteSend(command, signal) }
      finally { check() }
    } : remoteSend
    const [remote, channel] = await Promise.all([
      readAccountFood(input, scoped, check, preview),
      accountDiary(id, scoped, checkSession),
    ])
    check()
    const queue = preview ? undefined : await pendingMeals(remote, channel, check, token)
    return { remote, channel, queue }
  }
  async function reconcile(token?: string) {
    const first = await read(token)
    return first.queue?.refresh ? read(token) : first
  }
  // IndexedDB se comparte entre pestañas. Si hay una cola, consultar la cuenta
  // dentro del turno exclusivo para ver también los acuses de la pestaña anterior.
  async function synchronize() {
    if (!remoteSend || preview || typeof window === 'undefined') return reconcile()
    if (!(await readPendingMeals(id)).length) {
      const first = await read()
      if (!first.queue?.refresh) return first
    }
    const exclusive = () => withMealTurn(id, signal, check, reconcile)
    // Si Web Locks no está disponible o la espera vence, se mantiene la
    // reserva de IndexedDB. Un error de la sincronización nunca se reintenta aquí.
    let timeout: AbortSignal | undefined
    let started = false
    try {
      const locks = window.navigator.locks
      if (!locks || !AbortSignal.timeout || (signal && !AbortSignal.any)) return exclusive()
      timeout = AbortSignal.timeout(15_000)
      const wait = signal ? AbortSignal.any([signal, timeout]) : timeout
      return await locks.request('homegym-diary:' + id, { signal: wait }, () => {
        started = true
        return exclusive()
      })
    } catch (error) {
      const denied = error instanceof DOMException && ['SecurityError', 'NotSupportedError'].includes(error.name)
      if (started || signal?.aborted || (!timeout?.aborted && !denied)) throw error
      return exclusive()
    }
  }
  const { remote, channel, queue } = await synchronize()
  if (queue?.refresh) throw new Error('El diario cambió. Vuelve a abrirlo antes de confirmar la comida.')
  const { revision, plan, settings } = remote ?? await menuFor(input)
  const inventory = remote?.inventory ?? await stockStore.read(id, householdId)
  check()
  signal = undefined
  const { write } = channel
  // Las ediciones pendientes deben contrastarse con la versión que llegó de la
  // cuenta. Mantenerla separada de los datos que se entregan al editor.
  const diary = queue ? structuredClone(queue.diary) : channel.diary
  const offline = channel.offline || !!remote?.offline || !!queue?.waiting.length
  const allowOfflineSave = !!queue && !queue.conflicts.length
  function writable() {
    check()
    if (preview || offline) throw new Error('Abre el menú activo con conexión antes de guardar.')
  }
  const reload = async () => {
    // Si se ocultó la página después de guardar, repetir solo la lectura al
    // regresar. Nunca repetir la acción del editor ni reabrir otra sesión.
    for (;;) {
      if (activity?.signal.aborted) await activity.whenVisible()
      checkSession()
      const current = activity?.signal
      current?.throwIfAborted()
      try { return await loadFood(input, send, preview, activity) }
      catch (error) {
        if (!current?.aborted || current.reason !== error) throw error
      }
    }
  }
  const change = async (action: FoodChange) => {
    writable()
    if (remote) await remote.write({ type: 'changeFood', ...remote.scope, change: structuredClone(action) })
    else await menuFor(input, { revision, action: structuredClone(action) })
    return reload()
  }
  const visible = ({ key, meal, mode, localOnly, scope, revision }: PendingMeal) =>
    structuredClone({ key, meal, mode, localOnly, scope, revision })
  const reviewable = queue ? [...queue.earlier, ...queue.conflicts] : []
  const conflicts = reviewable.map(visible)
  async function dismissPending(key: string) {
    check()
    if (!queue || !reviewable.some(item => item.key === key)) throw new Error('Revisa los pendientes.')
    await queue.forget(key)
    return reload()
  }
  if (plan.status === 'review') {
    // El resumen puede contar turnos confirmados sin revelar el diario ni asumir porciones.
    const dates = new Set(plan.agenda.days.map(day => day.date))
    if (diary.profileId !== id || diary.entries.some(entry => entry.profileId !== id))
      throw new Error('El diario no corresponde al perfil activo.')
    const confirmedMeals = diary.entries.filter(entry => dates.has(entry.date))
      .map(({ profileId, date, slot }) => ({ profileId, date, slot }))
    const recordedSlots = new Set(confirmedMeals.map(entry => entry.date + '/' + entry.slot)).size
    return { status: 'review' as const, offline, plan, change, recordedSlots, confirmedMeals, conflicts, dismissPending }
  }
  const { menu, profile } = structuredClone(plan)
  const purchases = shoppingList(menu, inventory.stock)
  const day = (date: string) => {
    check()
    return foodDay(diary, menu, date)
  }
  // Una edición después de abrir la revisión invalida la confirmación.
  // Estas instantáneas viven sólo mientras la pantalla conserva la revisión.
  const previews = new WeakMap<MealReview, string>()
  function review(draft: MealDraft, mode: MealReview['mode'] = 'add') {
    check()
    if (!menu.days.some((day) => day.date === draft.date))
      throw new Error('La fecha no está en el menú.')
    const checked = reviewMeal(diary, profile, draft, mode)
    previews.set(checked, JSON.stringify(checked))
    return checked
  }
  // Altas, correcciones y eliminaciones comparten la misma revisión y el mismo
  // criterio para conservar una operación cuyo acuse se perdió.
  async function writeEntry(entry: ConfirmedMeal, mode: MealReview['mode'] | 'remove') {
    const { profileId, ...meal } = entry
    if (!write || profileId !== id) throw new Error('Revisa el perfil de la comida.')
    const previous = queue?.waiting.find(item => item.meal.id === entry.id)
    const canQueue = allowOfflineSave && (!previous || previous.localOnly) && queue
    if (!canQueue) writable()
    if (canQueue && previous) return canQueue.amend(previous, mode === 'remove' ? 'remove' : entry)
    if (canQueue && (offline || globalThis.navigator?.onLine === false)) {
      return canQueue.enqueue(entry, mode, true)
    }
    const scope = { foodScope: remote?.scope, revision: diary.revision }
    try {
      if (mode === 'remove') await write({ type: 'removeMeal', ...scope, mealId: entry.id })
      else await write({ type: 'saveMeal', ...scope, mode, confirmed: true, meal })
    } catch (error) {
      if (!canQueue || !(error instanceof DiaryUnavailable)) throw error
      await canQueue.enqueue(entry, mode, false)
    }
  }
  return {
    status: 'ready' as const, offline, allowOfflineSave,
    pending: queue?.waiting.map(visible) ?? [],
    conflicts, dismissPending,
    async undoRemoval(key: string) {
      check()
      const item = queue?.waiting.find(row => row.key === key && row.mode === 'remove')
      if (!queue || !item?.localOnly) throw new Error('Revisa el diario antes de deshacer la eliminación.')
      await queue.amend(item, 'undo')
      return reload()
    },
    plan,
    change,
    diary,
    inventory,
    purchases,
    day,
    acceptedWeek() {
      check()
      const week = buildFoodPlan(
        input,
        { ...settings, period: { start: plan.agenda.monday, days: 7 } },
        profile.exclusions ?? [],
      )
      if (week.status !== 'ready') throw new Error('Revisa la semana antes de compartir.')
      return profileMenu(week.menu, id)
    },
    /** Vista previa de la próxima semana. No activa un plan ni registra consumos. */
    nextWeek() {
      check()
      const fortnight = buildFoodPlan(
        input,
        {
          ...settings,
          period: { start: plan.agenda.monday, days: 14 },
        },
        profile.exclusions ?? [],
      )
      if (fortnight.status !== 'ready') throw new Error('Revisa las porciones de la semana.')
      const monday = fortnight.menu.days[7].date
      const template = menuWeek(fortnight.menu, monday)
      const upcoming = {
        ...template,
        // Conservar los turnos que la persona ya vio en su menú mensual o quincenal.
        days: template.days.map((day) => menu.days.find((item) => item.date === day.date) ?? day),
      }
      // Solo se arrastra el excedente después de cubrir los días anteriores del
      // período. Esto es una proyección de compras, no una deducción de consumo.
      return {
        monday,
        days: profileMenu(upcoming, id),
        purchases: shoppingList(upcoming, projectedStock(menu, inventory.stock, monday)),
      }
    },
    proposedWeekPurchases(source: FoodSource, exclusions: readonly Exclusion[]) {
      check()
      const agenda = activeAgenda(source)
      if (agenda.profileId !== id || agenda.householdId !== householdId || agenda.monday <= plan.agenda.monday)
        throw new Error('La compra prevista no corresponde al plan de este perfil.')
      const proposed = buildFoodPlan(source, { ...carryMenu(agenda, settings), portions: profile.portions }, exclusions)
      if (proposed.status !== 'ready') throw new Error('No se pudo calcular la compra prevista de este menú.')
      return shoppingList(proposed.menu, projectedStock(menu, inventory.stock, agenda.monday))
    },
    alternatives(mealId: string) {
      check()
      return dishAlternatives(menu, [profile], mealId)
    },
    draft(mealId: string) {
      check()
      const draft = plannedDraft(menu, id, mealId, diary)
      // Un turno de un menú largo puede aparecer en dos planes sucesivos.
      // Evitar confundir su alta con la copia anterior o con un borrado en curso.
      const reserved = queue?.earlier.some(item => item.meal.id === draft.id) ||
        queue?.waiting.some(item => item.mode === 'remove' && item.meal.id === draft.id)
      return reserved ? { ...draft, id: crypto.randomUUID() } : draft
    },
    review,
    consult(draft: MealDraft, context: IntakeContext = {}) {
      const checked = review(draft)
      const snapshot = input.mode === 'demo' ? input.snapshot : input.view.snapshot
      return { ...explainMeal(diary, checked, snapshot?.answers.age, context), review: checked }
    },
    async confirm(reviewed: MealReview, confirmed: boolean) {
      check()
      if (confirmed && previews.get(reviewed) !== JSON.stringify(reviewed)) {
        throw new Error('Vuelve a revisar la comida antes de confirmarla.')
      }
      if (!menu.days.some((day) => day.date === reviewed.draft.date))
        throw new Error('La fecha no está en el menú.')
      // Otra pestaña puede haber cambiado el menú mientras estaba abierta la
      // revisión. Capturar primero los datos mostrados, antes de ceder el turno.
      const pending = structuredClone(reviewed)
      if (confirmed && !allowOfflineSave) writable()
      if (confirmed && !remote && (await menuFor(input)).revision !== revision) {
        throw new Error('Cambió el menú. Vuelve a revisar la comida antes de confirmarla.')
      }
      check()
      if (write && confirmed) {
        const next = confirmMeal(diary, profile, pending, true)
        if (next === diary) return reload()
        const saved = next.entries.find(item => item.id === pending.draft.id)
        if (!saved) throw new Error('Vuelve a revisar la comida.')
        await writeEntry(saved, pending.mode)
      } else if (!write) await diaryStore.confirm(profile, pending, confirmed)
      return reload()
    },
    async remove(entryId: string) {
      check()
      if (!allowOfflineSave) writable()
      if (write) {
        const entry = diary.entries.find(row => row.id === entryId)
        if (!entry || !menu.days.some(day => day.date === entry.date))
          throw new Error('Vuelve a abrir la comida antes de eliminarla.')
        await writeEntry(entry, 'remove')
      } else await diaryStore.remove(id, entryId, diary.revision)
      return reload()
    },
    async saveStock(stock: Stock) {
      check()
      // Comprobar las unidades y el ámbito antes de comprometer la transacción.
      shoppingList(menu, stock)
      writable()
      if (remote) {
        if (stock.householdId !== householdId || stock.profileIds) throw new Error('Revisa el hogar de la compra.')
        await remote.write({ type: 'saveStock', ...remote.scope, pantry: stock.pantry ?? [], purchased: stock.purchased ?? [] })
      } else await stockStore.save(id, householdId, stock, inventory.revision)
      return reload()
    },
  }
}

export type FoodState = Awaited<ReturnType<typeof loadFood>>
export type ReadyFood = Extract<FoodState, { status: 'ready' }>
