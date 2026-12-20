import type { AccountFood, AccountView, FoodCommand } from '../../src/contracts/accounts'
import { key } from '../../src/food/catalog'
import { recipeAmounts, type Amount } from '../../src/food/shopping'
import { activeAgenda, editFoodPlan, carryMenu } from '../../src/integration/food-plan'
import { Denied, type Tx } from '../port'

const foodKey = (id: string) => 'food:' + id
const conflict = () => new Denied('Cambió el menú o la despensa. Actualiza la página antes de guardar.', 409)

export function eraseFood(tx: Tx, id: string): void {
  tx.remove(foodKey(id))
}

// Exportar el último estado guardado, sin crear preferencias al consultar la semana.
export async function exportFood(tx: Tx, id: string): Promise<AccountFood | undefined> {
  const saved = await tx.get<AccountFood>(foodKey(id))
  if (saved !== undefined && (saved?.profileId !== id || saved.stock?.householdId !== saved.householdId ||
      !Number.isSafeInteger(saved.revision) || saved.revision < 0)) throw conflict()
  return saved
}

// Puede haber sobrantes de una semana anterior. Validar contra el catálogo completo.
function amounts(items: readonly Amount[]): Amount[] {
  return items.map(({ ingredient, unit, quantity }) => {
    const name = key(ingredient)
    const [product] = recipeAmounts({ ingredients: [name] }, 1)
    if (product.unit !== unit || !Number.isFinite(quantity) || quantity < 0 ||
        !Number.isSafeInteger(Math.trunc(quantity))) {
      throw new Denied('Revisa las cantidades y las unidades de la despensa.', 400)
    }
    return { ingredient: name, unit, quantity }
  })
}

export async function accountFood(tx: Tx, view: AccountView, cmd: FoodCommand): Promise<AccountFood> {
  const source = { mode: 'account' as const, view }
  let agenda
  try {
    agenda = activeAgenda(source)
  } catch {
    throw new Denied('Necesitas una cuenta activa y un plan semanal aceptado para usar Alimentación.')
  }
  const { profileId, householdId, monday, revision: planRevision } = agenda
  const saved = await exportFood(tx, profileId)
  const sameHome = saved?.householdId === householdId
  const samePlan = sameHome && saved.monday === monday && saved.planRevision === planRevision
  const current: AccountFood = {
    profileId, householdId, monday, planRevision,
    revision: saved?.revision ?? 0,
    settings: samePlan ? saved.settings : carryMenu(agenda, sameHome && saved.monday < monday ? saved.settings : undefined),
    exclusions: saved?.exclusions ?? [],
    stock: sameHome ? saved.stock : { householdId },
  }
  if (cmd.type === 'readFood') return current
  if (cmd.revision !== current.revision || cmd.householdId !== householdId ||
      cmd.monday !== monday || cmd.planRevision !== planRevision ||
      !Number.isSafeInteger(current.revision + 1)) throw conflict()

  const next = { ...current, revision: current.revision + 1 }
  try {
    if (cmd.type === 'changeFood') {
      const edited = editFoodPlan(source, current.settings, current.exclusions, cmd.change)
      next.settings = edited.settings
      next.exclusions = edited.exclusions
    } else {
      next.stock = { householdId, pantry: amounts(cmd.pantry), purchased: amounts(cmd.purchased) }
    }
  } catch (error) {
    if (error instanceof Denied) throw error
    throw new Denied(error instanceof Error && error.name === 'Error'
      ? error.message : 'Revisa el menú y los productos de la despensa.', 400)
  }
  if (Buffer.byteLength(JSON.stringify(next)) > 192 * 1024)
    throw new Denied('El menú y la despensa alcanzaron su límite de almacenamiento.', 413)
  tx.put(foodKey(profileId), next)
  return next
}
