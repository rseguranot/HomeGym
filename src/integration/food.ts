import { openDB, type DBSchema } from 'idb'
import {
  dishAlternatives,
  foodDay,
  plannedDraft,
  reviewMeal,
  shoppingList,
  type Exclusion,
  type MealDraft,
  type MealReview,
  type Stock,
} from '../food'
import { diaryStore } from '../food/diary-store'
import { stockStore } from '../food/stock-store'
import { explainMeal, type IntakeContext } from './food-query'
import {
  activeAgenda,
  buildFoodPlan,
  editFoodPlan,
  initialMenu,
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
      const settings = (await menus.get(row)) ?? initialMenu(agenda)
      if (!change) {
        await tx.done
        return {
          revision: profile.revision,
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
      return { revision, plan: edited.plan }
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
  await Promise.all([forgetMenu(id), diaryStore.deleteProfile(id), stockStore.deleteProfile(id)])
}

/** El contexto de la pantalla se deriva de la sesión. Nunca importar IDs del formulario. */
export async function loadFood(source: FoodSource) {
  const input = structuredClone(source)
  const [id, householdId] = foodKey(input)
  const [{ revision, plan }, diary, inventory] = await Promise.all([
    menuFor(input),
    diaryStore.read(id),
    stockStore.read(id, householdId),
  ])
  const change = async (action: FoodChange) => {
    await menuFor(input, { revision, action: structuredClone(action) })
    return loadFood(input)
  }
  if (plan.status === 'review') return { status: 'review' as const, plan, change }
  const { menu, profile } = plan
  const purchases = shoppingList(menu, inventory.stock)
  const day = (date: string) => foodDay(diary, menu, date)
  // Una edición después de abrir la revisión invalida la confirmación.
  // Estas instantáneas viven sólo mientras la pantalla conserva la revisión.
  const previews = new WeakMap<MealReview, string>()
  function review(draft: MealDraft, mode: MealReview['mode'] = 'add') {
    if (!menu.days.some((day) => day.date === draft.date))
      throw new Error('La fecha no está en el menú.')
    const checked = reviewMeal(diary, profile, draft, mode)
    previews.set(checked, JSON.stringify(checked))
    return checked
  }
  return {
    status: 'ready' as const,
    plan,
    change,
    diary,
    inventory,
    purchases,
    day,
    alternatives: (mealId: string) => dishAlternatives(menu, [profile], mealId),
    draft: (mealId: string) => plannedDraft(menu, id, mealId),
    review,
    consult(draft: MealDraft, context: IntakeContext = {}) {
      const checked = review(draft)
      const snapshot = input.mode === 'demo' ? input.snapshot : input.view.snapshot
      return { ...explainMeal(diary, checked, snapshot?.answers.age, context), review: checked }
    },
    async confirm(reviewed: MealReview, confirmed: boolean) {
      if (confirmed && previews.get(reviewed) !== JSON.stringify(reviewed)) {
        throw new Error('Vuelve a revisar la comida antes de confirmarla.')
      }
      if (!menu.days.some((day) => day.date === reviewed.draft.date))
        throw new Error('La fecha no está en el menú.')
      // Otra pestaña puede haber cambiado el menú mientras estaba abierta la
      // revisión. Capturar primero los datos mostrados, antes de ceder el turno.
      const pending = structuredClone(reviewed)
      if (confirmed && (await menuFor(input)).revision !== revision) {
        throw new Error('Cambió el menú. Vuelve a revisar la comida antes de confirmarla.')
      }
      await diaryStore.confirm(profile, pending, confirmed)
      return loadFood(input)
    },
    async remove(entryId: string) {
      await diaryStore.remove(id, entryId, diary.revision)
      return loadFood(input)
    },
    async saveStock(stock: Stock) {
      // Comprobar las unidades y el ámbito antes de comprometer la transacción.
      shoppingList(menu, stock)
      await stockStore.save(id, householdId, stock, inventory.revision)
      return loadFood(input)
    },
  }
}

export type FoodState = Awaited<ReturnType<typeof loadFood>>
export type ReadyFood = Extract<FoodState, { status: 'ready' }>
