// @vitest-environment node
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stockStore, StockConflictError } from '../../src/food/stock-store'
import { shoppingList, type Amount, type Stock } from '../../src/food/shopping'

const home = 'casa-a'
const rice: Amount = { ingredient: 'arroz', unit: 'g', quantity: 125.5 }
const stock: Stock = {
  householdId: home,
  profileIds: ['p1', 'p2'],
  pantry: [rice, { ingredient: 'leche', unit: 'ml', quantity: 0 }],
  purchased: [{ ingredient: 'limón', unit: 'unidad', quantity: 0.5 }],
}
const empty = (householdId: string, revision = 0) => ({ stock: { householdId }, revision })

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function abortNextPut() {
  const put = IDBObjectStore.prototype.put
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value, id) {
    const request = put.call(this, value, id)
    this.transaction.abort()
    return request
  })
}

describe('Despensa local por perfil y hogar', () => {
  it('inicia en cero, persiste al reabrir y permite vaciar la despensa sin reiniciar la revisión', async () => {
    expect(await stockStore.read('p1', home)).toEqual(empty(home))
    const first = await stockStore.save('p1', home, stock, 0)
    expect(first).toEqual({ stock, revision: 1 })
    vi.resetModules()
    const { stockStore: reopened } = await import('../../src/food/stock-store')
    const saved = await reopened.read('p1', home)
    expect(saved).toEqual(first)
    const menu = { householdId: home, profileIds: ['p1', 'p2'], days: [] }
    expect(shoppingList(menu, saved.stock).leftovers).toEqual([rice, ...stock.purchased!])
    const cleared = await reopened.save('p1', home, { householdId: home }, saved.revision)
    expect(cleared).toEqual({ stock: { householdId: home }, revision: 2 })
    expect(await stockStore.read('p1', home)).toEqual(cleared)
  })

  it('separa titulares del mismo hogar y conserva la despensa de cada hogar al cambiar y volver', async () => {
    const first = await stockStore.save('p1', home, stock, 0)
    expect(await stockStore.read('p2', home)).toEqual(empty(home))
    expect(await stockStore.read('p1', 'casa-b')).toEqual(empty('casa-b'))
    const second = await stockStore.save('p2', home, { householdId: home, purchased: [rice] }, 0)
    const moved = await stockStore.save('p1', 'casa-b', { householdId: 'casa-b', pantry: [rice] }, 0)
    await expect(stockStore.save('p1', 'casa-b', first.stock, moved.revision)).rejects.toThrow(/hogar/)
    expect(await stockStore.read('p1', 'casa-b')).toEqual(moved)
    expect(await stockStore.read('p1', home)).toEqual(first)
    expect(await stockStore.read('p2', home)).toEqual(second)
  })

  it('toma una copia al invocar save y solo guarda los campos de Stock y Amount', async () => {
    const input = { householdId: home, profileIds: ['p1'], pantry: [{ ...rice, extra: 'omitir' }], note: 'omitir' }
    const saving = stockStore.save('p1', home, input, 0)
    input.pantry[0].quantity = 70
    input.profileIds.push('p2')
    const saved = await saving
    const expected = { revision: 1, stock: { householdId: home, profileIds: ['p1'], pantry: [rice] } }
    expect(saved).toEqual(expected)
    Object.assign(saved.stock.pantry![0], { quantity: 999 })
    expect(await stockStore.read('p1', home)).toEqual(expected)
  })

  it('solo acepta una escritura simultánea por revisión y conserva la ganadora ante un reintento obsoleto', async () => {
    const competing = { householdId: home, purchased: [rice] }
    const writes = await Promise.allSettled([
      stockStore.save('p1', home, stock, 0),
      stockStore.save('p1', home, competing, 0),
    ])
    const current = await stockStore.read('p1', home)
    expect(current.revision).toBe(1)
    expect(writes.filter(result => result.status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: current }])
    expect(writes.find(result => result.status === 'rejected')?.reason).toBeInstanceOf(StockConflictError)
    const lost = writes[0].status === 'fulfilled' ? competing : stock
    await expect(stockStore.save('p1', home, lost, 0)).rejects.toBeInstanceOf(StockConflictError)
    await expect(stockStore.save('p1', home, current.stock, 2)).rejects.toBeInstanceOf(StockConflictError)
    expect(await stockStore.read('p1', home)).toEqual(current)
    expect((await stockStore.save('p1', home, lost, current.revision)).revision).toBe(2)
  })

  it('dos pestañas con el mismo cambio consumen una sola revisión y no duplican existencias', async () => {
    const put = vi.spyOn(IDBObjectStore.prototype, 'put')
    const same = { purchased: stock.purchased, pantry: stock.pantry, profileIds: stock.profileIds, householdId: home }
    const [one, two] = await Promise.all([
      stockStore.save('p1', home, stock, 0),
      stockStore.save('p1', home, structuredClone(same), 0),
    ])
    expect(one).toEqual({ stock, revision: 1 })
    expect(two).toEqual(one)
    expect(await stockStore.save('p1', home, same, 0)).toEqual(one)
    expect(put).toHaveBeenCalledTimes(1)
    expect(await stockStore.read('p1', home)).toEqual(one)
  })

  it('solo considera reintento el cambio idéntico de la revisión inmediatamente anterior', async () => {
    await stockStore.save('p1', home, stock, 0)
    const changed = { ...stock, purchased: [rice] }
    await stockStore.save('p1', home, changed, 1)
    const current = await stockStore.save('p1', home, stock, 2)
    expect(await stockStore.save('p1', home, stock, 2)).toEqual(current)
    for (const revision of [0, 1, 4]) {
      await expect(stockStore.save('p1', home, stock, revision)).rejects.toBeInstanceOf(StockConflictError)
    }
    await expect(stockStore.save('p1', home, changed, 2)).rejects.toBeInstanceOf(StockConflictError)
    expect(await stockStore.read('p1', home)).toEqual(current)
  })

  it.each([
    { pantry: [{ ...rice, quantity: -0.5 }] },
    { purchased: [{ ...rice, quantity: NaN }] },
    { pantry: [{ ...rice, quantity: Infinity }] },
    { purchased: [{ ...rice, quantity: '10' }] },
    { pantry: [{ ...rice, unit: 'ml' }] },
    { purchased: [{ ...rice, unit: 'kg' }] },
    { pantry: [{ ...rice, ingredient: 'desconocido' }] },
    { purchased: [{ ...rice, ingredient: '  ' }] },
    { pantry: null },
    { purchased: [null] },
    { profileIds: [] },
    { profileIds: ['p1', 'p1'] },
    { profileIds: [' '] },
  ])('rechaza una despensa inválida sin alterar la revisión ni los productos previos %#', async patch => {
    const saved = await stockStore.save('p1', home, stock, 0)
    await expect(stockStore.save('p1', home, { ...stock, ...patch } as Stock, 1)).rejects.toThrow()
    expect(await stockStore.read('p1', home)).toEqual(saved)
  })

  it('rechaza claves vacías y revisiones inválidas', async () => {
    await expect(stockStore.read(' ', home)).rejects.toThrow(/perfil/)
    await expect(stockStore.read('p1', '')).rejects.toThrow(/hogar/)
    await expect(stockStore.save('', home, stock, 0)).rejects.toThrow(/perfil/)
    await expect(stockStore.deleteProfile(' ')).rejects.toThrow(/perfil/)
    for (const revision of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      await expect(stockStore.save('p1', home, stock, revision)).rejects.toThrow(/revisión/i)
    }
    expect(await stockStore.read('p1', home)).toEqual(empty(home))
  })

  it('borra todos los hogares del perfil solicitado sin confundir prefijos ni separadores', async () => {
    const add = (profile: string, householdId: string) =>
      stockStore.save(profile, householdId, { ...stock, householdId }, 0)
    await add('p', '1:casa')
    await add('p', 'otra')
    const keep = await add('p:1', 'casa')
    const sameHome = await add('p2', 'otra')
    await stockStore.deleteProfile('p')
    await stockStore.deleteProfile('p')
    expect(await stockStore.read('p', '1:casa')).toEqual(empty('1:casa', 3))
    expect(await stockStore.read('p', 'otra')).toEqual(empty('otra', 3))
    expect(await stockStore.read('p:1', 'casa')).toEqual(keep)
    expect(await stockStore.read('p2', 'otra')).toEqual(sameHome)
    await expect(stockStore.save('p', 'otra', { householdId: 'otra' }, 1)).rejects.toBeInstanceOf(StockConflictError)
  })

  it('invalida vistas de revisión cero aunque aún no se hubiera guardado ningún hogar', async () => {
    const previous = await stockStore.read('p1', home)
    await stockStore.deleteProfile('p1')
    await expect(stockStore.save('p1', home, stock, previous.revision)).rejects.toBeInstanceOf(StockConflictError)
    await expect(stockStore.save('p1', home, previous.stock, 0)).rejects.toBeInstanceOf(StockConflictError)
    expect(await stockStore.read('p1', home)).toEqual(empty(home, 1))
    expect(await stockStore.read('p1', 'nuevo')).toEqual(empty('nuevo', 1))
    expect(await stockStore.read('p2', home)).toEqual(empty(home))
  })

  it('conserva solo una generación mayor que todas las revisiones de los hogares al borrar', async () => {
    await stockStore.save('p1', home, stock, 0)
    await stockStore.save('p1', home, { householdId: home, pantry: [rice] }, 1)
    await stockStore.save('p1', 'otra', { householdId: 'otra' }, 0)
    await stockStore.deleteProfile('p1')
    const db = await openDB('homegym-food-stock', 1)
    try {
      expect(await db.getAll('stock')).toEqual([3])
      expect(await db.getAllKeys('stock')).toEqual([['p1']])
    } finally {
      db.close()
    }
    vi.resetModules()
    const { stockStore: reopened } = await import('../../src/food/stock-store')
    const clean = await reopened.read('p1', home)
    expect(clean).toEqual(empty(home, 3))
    expect(await reopened.read('p1', 'otra')).toEqual(empty('otra', 3))
    for (const revision of [0, 1, 2]) {
      await expect(reopened.save('p1', home, stock, revision)).rejects.toThrow(/cambió/)
    }
    expect(await reopened.save('p1', home, stock, clean.revision)).toEqual({ stock, revision: 4 })
    expect(await reopened.read('p1', 'otra')).toEqual(empty('otra', 3))
  })

  it('un borrado concurrente con un primer guardado siempre deja el perfil vacío', async () => {
    const [write, removal] = await Promise.allSettled([
      stockStore.save('p1', home, stock, 0), stockStore.deleteProfile('p1'),
    ])
    expect(removal.status).toBe('fulfilled')
    if (write.status === 'rejected') expect(write.reason).toBeInstanceOf(StockConflictError)
    expect(await stockStore.read('p1', home)).toEqual(empty(home, write.status === 'fulfilled' ? 2 : 1))
    await expect(stockStore.save('p1', home, stock, 0)).rejects.toBeInstanceOf(StockConflictError)
  })

  it('revierte el borrado completo si se interrumpe la escritura del contador', async () => {
    const first = await stockStore.save('p1', home, stock, 0)
    const other = await stockStore.save('p1', 'otra', { householdId: 'otra', pantry: [rice] }, 0)
    abortNextPut()
    await expect(stockStore.deleteProfile('p1')).rejects.toThrow(/almacenamiento/)
    expect(await stockStore.read('p1', home)).toEqual(first)
    expect(await stockStore.read('p1', 'otra')).toEqual(other)
    expect(await stockStore.read('p1', 'nuevo')).toEqual(empty('nuevo'))
    await stockStore.deleteProfile('p1')
    expect(await stockStore.read('p1', home)).toEqual(empty(home, 2))
  })

  it('no confirma una escritura abortada y permite reintentar con la misma revisión', async () => {
    const saved = await stockStore.save('p1', home, stock, 0)
    abortNextPut()
    const cleared = { householdId: home }
    await expect(stockStore.save('p1', home, cleared, 1)).rejects.toThrow(/almacenamiento/)
    expect(await stockStore.read('p1', home)).toEqual(saved)
    expect(await stockStore.save('p1', home, cleared, 1)).toEqual({ stock: cleared, revision: 2 })
  })

  it('distingue un fallo de IndexedDB de una despensa vacía', async () => {
    vi.stubGlobal('indexedDB', undefined)
    await expect(stockStore.read('p1', home)).rejects.toThrow(/almacenamiento/)
    await expect(stockStore.save('p1', home, stock, 0)).rejects.toThrow(/almacenamiento/)
    await expect(stockStore.deleteProfile('p1')).rejects.toThrow(/almacenamiento/)
  })
})
