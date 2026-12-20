import type { AccountFood, AccountView, FoodCommand } from '../../src/contracts/accounts'
import { key } from '../../src/food/catalog'
import { recipeAmounts, type Amount } from '../../src/food/shopping'
import { activeAgenda, editFoodPlan, carryMenu } from '../../src/integration/food-plan'
import { Denied, type Tx } from '../port'

const foodKey = (id: string) => 'food:' + id
const conflict = () => new Denied('Cambió el menú o la despensa. Actualiza la página antes de guardar.', 409)
type FoodRecord = AccountFood | { profileId: string; revision: number; revisionOnly: true }

export function eraseFood(tx: Tx, id: string): void {
  tx.remove(foodKey(id))
}

async function readFoodRecord(tx: Tx, id: string): Promise<FoodRecord | undefined> {
  const saved = await tx.get<FoodRecord>(foodKey(id))
  if (saved !== undefined && (saved?.profileId !== id || !Number.isSafeInteger(saved.revision) || saved.revision < 0 ||
      ('revisionOnly' in saved ? saved.revisionOnly !== true :
        !saved.householdId || saved.stock?.householdId !== saved.householdId))) throw conflict()
  return saved
}

// El marcador permite rechazar escrituras previas incluso si no se había guardado un menú.
export async function invalidateFoodEdits(tx: Tx, profileId: string) {
  const record = await readFoodRecord(tx, profileId)
  const revision = (record?.revision ?? 0) + 1
  if (!Number.isSafeInteger(revision)) throw conflict()
  tx.put(foodKey(profileId), record ? { ...record, revision } : { profileId, revision, revisionOnly: true })
}

// La exportación contiene datos del titular y omite el marcador de concurrencia.
export async function exportFood(tx: Tx, id: string): Promise<AccountFood | undefined> {
  const record = await readFoodRecord(tx, id)
  if (record && !('revisionOnly' in record)) return record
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
  const record = await readFoodRecord(tx, profileId)
  const saved = record && !('revisionOnly' in record) ? record : undefined
  const sameHome = saved?.householdId === householdId
  const samePlan = sameHome && saved.monday === monday && saved.planRevision === planRevision
  const current: AccountFood = {
    profileId, householdId, monday, planRevision,
    revision: record?.revision ?? 0,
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
