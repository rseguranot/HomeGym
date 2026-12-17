import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { demoMemory } from '../../src/coach/demo-memory'
import { memoryLimits, type MemoryScope } from '../../src/coach/memory'
import { planner } from '../../src/data/planner'

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const status = (profileId: string) => demoMemory(profileId, { type: 'status' })
const remember = (profileId: string, revision: number, text: string, scope: MemoryScope = 'profile') =>
  demoMemory(profileId, { type: 'remember', revision, text, scope })

describe('Memoria del coach en la demo local', () => {
  it('aísla los perfiles de la demo sin consultar la red, incluso con el mismo ID de recuerdo', async () => {
    const offline = vi.fn(() => { throw new Error('Sin conexión') })
    vi.stubGlobal('fetch', offline)
    const [first, second] = planner.profiles
    const [a, b] = await Promise.all([
      remember(first.id, 0, '  Prefiero   respuestas\nbreves. '),
      remember(second.id, 0, 'Dame más detalles.'),
    ])
    expect(a).toEqual({ revision: 1, entries: [{ id: 1, scope: 'profile', text: 'Prefiero respuestas breves.' }] })
    expect(b.entries[0].id).toBe(a.entries[0].id)
    const edited = await demoMemory(first.id, {
      type: 'edit', revision: a.revision, id: a.entries[0].id, text: 'Prefiero ejemplos.',
    })
    expect(edited.entries[0].text).toBe('Prefiero ejemplos.')
    expect(await status(first.id)).toEqual(edited)
    expect(await status(second.id)).toEqual(b)
    expect(offline).not.toHaveBeenCalled()
  })

  it.each(['', '  ', 'ana@example.test', 'demo:ana'])('rechaza el identificador inválido «%s»', async id => {
    await expect(status(id)).rejects.toThrow(/identificador/i)
  })

  it('solo confirma uno de dos cambios concurrentes sobre la misma revisión', async () => {
    const { revision, entries: [entry] } = await remember('ana', 0, 'Texto inicial')
    const results = await Promise.allSettled([
      demoMemory('ana', { type: 'edit', revision, id: entry.id, text: 'Texto corregido' }),
      demoMemory('ana', { type: 'forget', revision, id: entry.id }),
    ])
    const saved = await status('ana')
    expect(saved.revision).toBe(revision + 1)
    expect(saved.entries.map(item => item.text)).not.toContain(entry.text)
    expect(results).toContainEqual({ status: 'fulfilled', value: saved })
    expect(results).toContainEqual({ status: 'rejected', reason: expect.objectContaining({
      message: expect.stringMatching(/memoria cambió/),
    }) })
  })

  it('vence «solo hoy» a medianoche en la zona donde se guardó y persiste la limpieza al consultar', async () => {
    const options = Intl.DateTimeFormat().resolvedOptions()
    const zone = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ ...options, timeZone: 'America/Santo_Domingo' })
    const midnight = Date.UTC(2027, 1, 1, 4)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(midnight - 60_000)
    const fixed = await remember('ana', 0, 'Me gustan las explicaciones cortas.')
    const added = await remember('ana', fixed.revision, 'Entreno de noche.', 'today')
    const edited = await demoMemory('ana', {
      type: 'edit', revision: added.revision, id: added.entries[1].id, text: 'Hoy descanso.',
    })
    expect(edited.entries[1]).toEqual({ id: added.entries[1].id, text: 'Hoy descanso.', scope: 'today' })
    zone.mockReturnValue({ ...options, timeZone: 'America/Los_Angeles' })
    expect(await status('ana')).toEqual(edited)
    clock.mockReturnValue(midnight)
    const cleaned = await status('ana')
    expect(cleaned).toEqual({ revision: edited.revision + 1, entries: fixed.entries })
    clock.mockReturnValue(midnight - 60_000)
    expect(await status('ana')).toEqual(cleaned)

    const local = await remember('ana', cleaned.revision, 'Salgo temprano.', 'today')
    clock.mockReturnValue(Date.UTC(2027, 1, 1, 7, 59))
    expect(await status('ana')).toEqual(local)
    clock.mockReturnValue(Date.UTC(2027, 1, 1, 8))
    expect((await status('ana')).entries).toEqual(fixed.entries)
  })

  it('aplica los límites de texto Unicode y cantidad sin perder los recuerdos guardados', async () => {
    const text = '🏠'.repeat(memoryLimits.text)
    await expect(remember('ana', 0, ' \n ')).rejects.toThrow(RangeError)
    let saved = await remember('ana', 0, text)
    await expect(demoMemory('ana', {
      type: 'edit', revision: saved.revision, id: saved.entries[0].id, text: text + 'x',
    })).rejects.toThrow(RangeError)
    for (let i = 1; i < memoryLimits.entries; i++) {
      saved = await remember('ana', saved.revision, 'Ejemplo ' + i)
    }
    await expect(remember('ana', saved.revision, 'Otro')).rejects.toThrow(/llena/)
    expect(saved.entries[0].text).toBe(text)
    expect(await status('ana')).toEqual(saved)
  })

  it('olvida la última entrada sin reutilizar la revisión ni aceptar una corrección atrasada', async () => {
    const { revision, entries: [{ id }] } = await remember('ana', 0, 'Para borrar.')
    const empty = await demoMemory('ana', { type: 'forget', id, revision })
    expect(empty).toEqual({ revision: revision + 1, entries: [] })
    await expect(demoMemory('ana', { type: 'edit', id, revision, text: 'Anterior.' })).rejects.toThrow(/cambió/)
    await expect(demoMemory('ana', { type: 'forget', id, revision: empty.revision })).rejects.toThrow(/disponible/)
    expect(await status('ana')).toEqual(empty)
    const next = await remember('ana', empty.revision, 'Nuevo.')
    expect(next.entries[0].id).not.toBe(id)
  })

  it('no anuncia un cambio si IndexedDB aborta la escritura', async () => {
    const saved = await remember('juan', 0, 'Original.')
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key)
      this.transaction.abort()
      return request
    })
    await expect(remember('juan', saved.revision, 'Interrumpido.')).rejects.toThrow()
    expect(await status('juan')).toEqual(saved)
  })
})
