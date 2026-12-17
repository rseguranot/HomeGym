import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb'
import { key } from './catalog'
import { recipeAmounts, type Amount, type Stock } from './shopping'

type StockKey = [profileId: string, householdId: string]
type Snapshot = { stock: Stock; revision: number }
// [perfil, hogar] guarda la despensa. [perfil] solo guarda la generación tras un borrado.
type Saved = Snapshot | number
interface StockDB extends DBSchema {
  stock: { key: StockKey | [string]; value: Saved }
}

export class StockConflictError extends Error {}

function validId(id: string) {
  return typeof id === 'string' && id.trim().length > 0
}

function stockKey(profileId: string, householdId: string): StockKey {
  if (!validId(profileId) || !validId(householdId)) throw new Error('Falta el perfil o el hogar de la despensa.')
  return [profileId, householdId]
}

function amounts(items: readonly Amount[]): Amount[] {
  if (!Array.isArray(items)) throw new Error('Revisa los productos de la despensa.')
  return Array.from(items, item => {
    if (!item || !validId(item.ingredient)) throw new Error('Revisa el ingrediente de la despensa.')
    const { ingredient, unit, quantity } = item
    const [expected] = recipeAmounts({ ingredients: [key(ingredient)] }, 1)
    if (unit !== expected.unit || !Number.isFinite(quantity) || quantity < 0) {
      throw new Error('Revisa la cantidad y la unidad disponibles.')
    }
    return { ingredient, unit, quantity }
  })
}

// profileIds selecciona comensales para la compra. La clave del titular siempre
// se obtiene por separado del perfil y el hogar vigentes en la sesión.
function copyStock(stock: Stock, householdId: string): Stock {
  if (stock?.householdId !== householdId) throw new Error('La despensa pertenece a otro hogar.')
  const { profileIds, pantry, purchased } = stock
  if (profileIds !== undefined && (!Array.isArray(profileIds) || !profileIds.length ||
      new Set(profileIds).size !== profileIds.length || !Array.from(profileIds).every(validId))) {
    throw new Error('Revisa los perfiles de la compra.')
  }
  return {
    householdId,
    ...(profileIds !== undefined && { profileIds: [...profileIds] }),
    ...(pantry !== undefined && { pantry: amounts(pantry) }),
    ...(purchased !== undefined && { purchased: amounts(purchased) }),
  }
}

type Mode = 'readonly' | 'readwrite'
type Transaction<M extends Mode> = IDBPTransaction<StockDB, ['stock'], M>
async function transact<M extends Mode, T>(
  mode: M, run: (tx: Transaction<M>) => Promise<T>,
): Promise<T> {
  let db: IDBPDatabase<StockDB> | undefined
  try {
    db = await openDB<StockDB>('homegym-food-stock', 1, {
      upgrade(database) { database.createObjectStore('stock') },
    })
    const tx = db.transaction('stock', mode)
    try {
      const result = await run(tx)
      await tx.done
      return result
    } catch (error) {
      try { tx.abort() } catch { /* La transacción ya terminó. */ }
      await tx.done.catch(() => undefined)
      throw error
    }
  } catch (cause) {
    if (cause instanceof StockConflictError) throw cause
    throw new Error('No se pudo acceder al almacenamiento local de la despensa.', { cause })
  } finally {
    db?.close()
  }
}

function revisionOf(saved: Saved) {
  const revision = typeof saved === 'number' ? saved : saved.revision
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Revisión de despensa inválida.')
  return revision
}

async function load<M extends Mode>(tx: Transaction<M>, id: StockKey) {
  const row = await tx.store.get(id)
  if (row === undefined) {
    const generation = await tx.store.get([id[0]])
    if (generation !== undefined && typeof generation !== 'number') throw new Error('Generación de despensa inválida.')
    return { revision: generation === undefined ? 0 : revisionOf(generation) }
  }
  if (typeof row === 'number') throw new Error('Despensa inválida.')
  return { stock: copyStock(row.stock, id[1]), revision: revisionOf(row) }
}

export const stockStore = {
  async read(profileId: string, householdId: string): Promise<Snapshot> {
    const id = stockKey(profileId, householdId)
    const saved = await transact('readonly', tx => load(tx, id))
    return { stock: saved.stock ?? { householdId }, revision: saved.revision }
  },

  async save(profileId: string, householdId: string, stock: Stock, revision: number): Promise<Snapshot> {
    const id = stockKey(profileId, householdId)
    if (!Number.isSafeInteger(revision) || revision < 0 || !Number.isSafeInteger(revision + 1)) {
      throw new Error('Revisión de despensa inválida.')
    }
    const next = { stock: copyStock(stock, householdId), revision: revision + 1 }
    // Leer y comparar dentro de la misma transacción evita que dos pestañas se sobrescriban.
    return transact('readwrite', async tx => {
      const current = await load(tx, id)
      // copyStock ordena y valida los campos de ambas copias. Solo una escritura
      // real de la misma revisión puede repetirse, nunca el borrado del perfil.
      if (current.stock && current.revision === next.revision &&
          JSON.stringify(current.stock) === JSON.stringify(next.stock)) {
        return { stock: current.stock, revision: current.revision }
      }
      if (current.revision !== revision) {
        throw new StockConflictError('La despensa cambió. Vuelve a cargarla antes de guardar.')
      }
      await tx.store.put(next, id)
      return next
    })
  },

  async deleteProfile(profileId: string): Promise<void> {
    if (!validId(profileId)) throw new Error('Falta el perfil de la despensa.')
    return transact('readwrite', async tx => {
      // El rango incluye el contador anterior y todos los hogares de este perfil.
      const range = IDBKeyRange.bound([profileId], [profileId, []], false, true)
      const rows = await tx.store.getAll(range)
      const latest = rows.reduce<number>((max, row) => Math.max(max, revisionOf(row)), 0)
      const generation = revisionOf(latest + 1)
      await tx.store.delete(range)
      await tx.store.put(generation, [profileId])
    })
  },
}
