import { describe, expect, it } from 'vitest'
import { memoryStore } from '../../server/store'
import { coachMemory, eraseProfileMemory, memoryLimits } from '../../src/coach'
import { ana, juan, rosa } from './fixtures'

describe('Memoria personal del coach', () => {
  it('consulta y corrige solo los resúmenes del perfil autenticado', async () => {
    const store = memoryStore()
    const a = coachMemory(store, ana, 'UTC')
    const b = coachMemory(store, juan, 'UTC')
    const c = coachMemory(store, rosa, 'UTC')
    const first = await a.add(0, ' Prefiere   explicaciones.\n', 'profile')
    expect(first.entries[0].text).toBe('Prefiere explicaciones.')
    expect(await b.summary()).toBe('')
    expect(await c.summary()).toBe('')
    await expect(b.correct(0, first.entries[0].id, 'Otra idea')).rejects.toThrow(/disponible/)
    await b.add(0, 'Prefiere retos.', 'profile')
    await a.correct(first.revision, first.entries[0].id, 'Prefiere ánimo.')
    expect(await coachMemory(store, ana, 'UTC').summary()).toBe('Prefiere ánimo.')
    expect(await b.summary()).toBe('Prefiere retos.')
    expect(() => coachMemory(store, { ...ana, status: 'inactive' }, 'UTC')).toThrow(/activa/)
  })

  it('elimina el texto y evita recrearlo con una revisión antigua', async () => {
    const store = memoryStore()
    const memory = coachMemory(store, ana, 'UTC')
    const first = await memory.add(0, 'Noches.', 'profile')
    const id = first.entries[0].id
    const empty = await memory.remove(first.revision, id)
    await expect(memory.correct(first.revision, id, 'Noches.')).rejects.toThrow(/cambió/)
    await expect(memory.add(first.revision, 'Noches.', 'profile')).rejects.toThrow(/cambió/)
    await expect(memory.correct(empty.revision, id, 'Noches.')).rejects.toThrow(/disponible/)
    const latest = await memory.add(empty.revision, 'Tardes.', 'profile')
    expect(latest.entries[0].id).not.toBe(id)
    expect(await memory.summary()).toBe('Tardes.')
    await store.run(async tx => eraseProfileMemory(tx, ana.snapshot.profile.id))
    expect(await memory.view()).toEqual({ entries: [], revision: 0 })
  })

  it('«solo hoy» caduca a medianoche local aun después de corregirlo y cambiar la zona', async () => {
    const store = memoryStore()
    let now = Date.UTC(2027, 1, 1, 3, 59)
    const memory = coachMemory(store, ana, 'America/La_Paz', () => now)
    const first = await memory.add(0, 'Horario habitual por la tarde.', 'profile')
    const next = await memory.add(first.revision, 'Cambiar el horario.', 'today')
    await memory.correct(next.revision, next.entries[1].id, 'Entrenar esta mañana.')
    expect(await memory.summary()).toContain('Solo hoy · Entrenar esta mañana.')
    now += 60_000
    const reopened = coachMemory(store, ana, 'America/Los_Angeles', () => now)
    expect(await reopened.summary()).toBe('Horario habitual por la tarde.')
    expect((await memory.view()).entries).toHaveLength(1)
    now -= 60_000
    expect(await memory.summary()).toBe('Horario habitual por la tarde.')
  })

  it('dos cambios simultáneos no sobrescriben silenciosamente la revisión más reciente', async () => {
    const memory = coachMemory(memoryStore(), ana, 'UTC')
    const { revision, entries } = await memory.add(0, 'Texto inicial', 'profile')
    const edits = await Promise.allSettled([
      memory.correct(revision, entries[0].id, 'Corrección'),
      memory.remove(revision, entries[0].id),
    ])
    expect(edits.filter(edit => edit.status === 'fulfilled')).toHaveLength(1)
    expect((await memory.view()).revision).toBe(revision + 1)
    expect(await memory.summary()).not.toContain('Texto inicial')
  })

  it('limita caracteres Unicode y cantidad sin truncar ni olvidar entradas anteriores', async () => {
    const memory = coachMemory(memoryStore(), ana, 'UTC')
    expect(() => memory.add(0, '   ', 'profile')).toThrow()
    expect(() => memory.add(0, 'a'.repeat(memoryLimits.text + 1), 'profile')).toThrow()
    const text = '🏠'.repeat(memoryLimits.text)
    let book = await memory.add(0, text, 'profile')
    expect(() => memory.correct(book.revision, book.entries[0].id, text + 'x')).toThrow()
    for (let i = 1; i < memoryLimits.entries; i++) {
      book = await memory.add(book.revision, text, 'profile')
    }
    await expect(memory.add(book.revision, 'Una más', 'profile')).rejects.toThrow(/llena/)
    const summary = await memory.summary()
    expect([...summary].length).toBeLessThanOrEqual(memoryLimits.summary)
    expect(summary.split('\n').every(line => line === text)).toBe(true)
    expect((await memory.view()).entries).toHaveLength(memoryLimits.entries)
  })
})
