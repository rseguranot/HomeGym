import { describe, expect, it, vi } from 'vitest'
import { archiveWeek, archivedWeek, eraseWeeks, exportWeeks } from '../../server/accounts/archive'
import { memoryStore } from '../../server/store'
import type { Snapshot } from '../../src/contracts'
import { changeBreak } from '../../src/domain/breaks'
import { generatePlan } from '../../src/domain/plan'
import { recover, recovery } from '../../src/domain/recovery'
import { shift } from '../../src/progress/core'
import { example } from '../domain/example'

const monday = '2026-12-28'
const next = '2027-01-04'
function week(id = 'perfil-1', date = monday) {
  const profile = { id, name: 'Ana', email: id + '@example.test' }
  const answers = structuredClone(example)
  const active = generatePlan(id, answers, 4, new Date(date + 'T12:00:00'))
  return { profile, answers, active, step: 5, revision: 5 } satisfies Snapshot
}

function archive() {
  const store = memoryStore()
  return {
    store,
    save: (state: Snapshot) => store.run(tx => archiveWeek(tx, state)),
    find: (id: string, workout: string) => store.run(tx => archivedWeek(tx, id, workout)),
    list: (id: string) => store.run(tx => exportWeeks(tx, id)),
    erase: (id: string) => store.run(tx => eraseWeeks(tx, id)),
  }
}

describe('Archivo privado de semanas del piloto', () => {
  it('guarda la semana aceptada sin anidar historiales y protege la copia contra mutaciones', async () => {
    const { save, list } = archive()
    const original = week()
    const snapshot = { ...structuredClone(original), history: [week('otro').active], extra: 'omitido' }
    Object.assign(snapshot.active, { history: [original] })
    Object.assign(snapshot.profile, { history: [original] })
    await save(snapshot)
    snapshot.active.days[0].workout!.exercises.length = 0
    snapshot.answers.days.push(1)
    const result = await list(original.profile.id)
    expect(result).toEqual([original])
    result[0].profile.name = 'Cambio'
    result[0].active!.days[0].meals.length = 0
    expect(await list(original.profile.id)).toEqual([original])
  })

  it('ordena por lunes, separa perfiles y resuelve el cierre con solo el índice y una semana', async () => {
    const { store, save, list, find } = archive()
    const first = week(), second = week('perfil-1', next), other = week('perfil-2')
    const id = first.profile.id
    const workout = first.active.days[0].workout!.id
    await save(second)
    await save(other)
    await save(first)
    expect(await list(id)).toEqual([first, second])
    expect(await list(other.profile.id)).toEqual([other])
    expect(await list('sin-historial')).toEqual([])
    await store.run(async tx => {
      const reads = vi.spyOn(tx, 'get')
      expect(await archivedWeek(tx, id, workout)).toEqual(first)
      expect(reads).toHaveBeenCalledTimes(2)
    })
    for (const invalid of [other.active.days[0].workout!.id, workout + '-extra',
      id + '-2027-02-30-w', id + '-2026-12-29-w', id + '-2026-12-21-w', '']) {
      expect(await find(id, invalid)).toBeUndefined()
    }
    expect(await find(other.profile.id, workout)).toBeUndefined()
  })

  it('localiza una rutina recuperada y luego pausada por su identificador original', async () => {
    const { save, find } = archive()
    const state = week()
    const now = new Date('2026-12-29T06:00:00')
    const move = recovery(state, monday, now)!
    const moved = recover(state, state.revision, move, now)
    const paused = changeBreak(moved, { type: 'trainingBreak', from: move.to, through: move.to, paused: true })
    expect(paused.active!.days[1].pausedWorkout?.id).toBe(move.workoutId)
    await save(paused)
    expect(await find(state.profile.id, move.workoutId)).toEqual(paused)
    expect(await find(state.profile.id, state.profile.id + '-' + move.to + '-w')).toBeUndefined()
  })

  it('reintenta altas concurrentes sin sobrescribir otras semanas ni aceptar versiones contradictorias', async () => {
    const { save, list } = archive()
    const first = week(), second = week('perfil-1', next)
    await Promise.all([save(first), save(second), save(structuredClone(first))])
    const different = structuredClone(first)
    different.active.days[0].workout!.time = '12:15'
    await expect(save(different)).rejects.toMatchObject({ status: 409 })
    expect(await list(first.profile.id)).toEqual([first, second])
  })

  it('rechaza titulares, revisiones, calendarios, comidas y rutinas inconsistentes sin crear registros', async () => {
    const { save, list, erase } = archive()
    const original = week(), { profile, active } = original
    const paused = changeBreak(original, { type: 'trainingBreak', from: monday, through: monday, paused: true })
    paused.active!.days[0].pausedWorkout!.id = week('otro').active.days[0].workout!.id
    const duplicate = structuredClone(original)
    duplicate.active.days[2].workout!.id = duplicate.active.days[0].workout!.id
    const swapped = structuredClone(original)
    const [first, , third] = swapped.active.days
    first.workout = active.days[2].workout
    third.workout = active.days[0].workout
    const dual = structuredClone(original)
    dual.active.days[0].pausedWorkout = dual.active.days[0].workout
    const foreignMeal = structuredClone(original)
    foreignMeal.active.days[3].meals[2].id = 'otro-2026-12-31-m2'
    const foreignWeek = structuredClone(original)
    foreignWeek.active.days[0].workout!.id = profile.id + '-' + next + '-w'
    const invalidDate = structuredClone(original)
    invalidDate.active.days[1].date = monday
    for (const bad of [
      { ...original, active: undefined, draft: active },
      { ...original, profile: { ...profile, id: ' ' } },
      { ...original, active: { ...active, profileId: 'otro' } },
      { ...original, active: { ...active, monday: '2026-12-29' } },
      { ...original, active: { ...active, days: active.days.slice(1) } },
      { ...original, revision: active.revision - 1 },
      paused, duplicate, swapped, dual, foreignMeal, foreignWeek, invalidDate,
    ]) await expect(save(bad)).rejects.toMatchObject({ status: 409 })
    await expect(erase('perfil-1:2026-12-28')).rejects.toMatchObject({ status: 409 })
    expect(await list(profile.id)).toEqual([])
  })

  it('detecta un índice ajeno, una semana cambiada o ausente y evita una exportación parcial', async () => {
    const { store, save, list, find, erase } = archive()
    const first = week(), id = first.profile.id
    await save(first)
    const workout = first.active.days[0].workout!.id
    await store.run(async tx => tx.put('weeks:' + id, { profileId: 'otro', mondays: [monday] }))
    await expect(list(id)).rejects.toMatchObject({ status: 409 })
    await store.run(async tx => {
      tx.put('weeks:' + id, { profileId: id, mondays: [monday] })
      tx.put('week:' + id + ':' + monday, week('otro'))
    })
    await expect(find(id, workout)).rejects.toMatchObject({ status: 409 })
    await expect(erase(id)).rejects.toMatchObject({ status: 409 })
    await store.run(async tx => tx.remove('week:' + id + ':' + monday))
    await expect(list(id)).rejects.toMatchObject({ status: 409 })
    await expect(save(first)).rejects.toMatchObject({ status: 409 })
  })

  it('borra únicamente las filas del titular, permite reintentar y revierte junto con la cuenta', async () => {
    const { store, save, list, erase } = archive()
    const first = week(), second = week('perfil-1', next), other = week('perfil-2')
    const id = first.profile.id
    await save(first)
    await save(second)
    await save(other)
    await expect(store.run(async tx => {
      await eraseWeeks(tx, id)
      throw new Error('Revertir la baja')
    })).rejects.toThrow('Revertir')
    expect(await list(id)).toEqual([first, second])
    await erase(id)
    await erase(id)
    expect(await list(id)).toEqual([])
    expect(await list(other.profile.id)).toEqual([other])
    await store.run(async tx => {
      for (const key of ['weeks:' + id, 'week:' + id + ':' + monday, 'week:' + id + ':' + next]) {
        expect(await tx.get(key)).toBeUndefined()
      }
    })
  })

  it('amplía un índice anterior lleno sin migración, mantiene dos lecturas y borra por bloque', async () => {
    const { store, save, list, find } = archive()
    const id = 'perfil-1'
    const weeks = Array.from({ length: 48 }, (_, i) => week(id, shift(monday, i * 7)))
    await store.run(async tx => {
      tx.put('weeks:' + id, { profileId: id, mondays: weeks.map(w => w.active.monday) })
      for (const w of weeks) tx.put('week:' + id + ':' + w.active.monday, w)
    })
    const extra = week(id, shift(monday, 48 * 7))
    await save(extra)
    await save(extra)
    expect(await list(id)).toEqual([...weeks, extra])
    expect(await find(id, weeks[47].active.days[0].workout!.id)).toEqual(weeks[47])
    await store.run(async tx => {
      const reads = vi.spyOn(tx, 'get')
      expect(await archivedWeek(tx, id, extra.active.days[0].workout!.id)).toEqual(extra)
      expect(reads).toHaveBeenCalledTimes(2)
    })
    await store.run(async tx => {
      for (let i = 0; i < 51; i++) await tx.get('otra:' + i)
      await eraseWeeks(tx, id)
    })
    expect(await list(id)).toEqual([])
  })

  it('impide exportar o borrar bloques truncados y semanas intercambiadas', async () => {
    const { store, save, list, erase } = archive()
    const a = week(), id = a.profile.id, b = week(id, next)
    await save(a)
    await save(b)
    const key = 'week:' + id + ':' + monday
    for (const block of [[a], [b, a], [a, week('otro', next)], [a, b, a]]) {
      await store.run(async tx => tx.put(key, block))
      await expect(list(id)).rejects.toMatchObject({ status: 409 })
      await expect(erase(id)).rejects.toMatchObject({ status: 409 })
    }
    await store.run(async tx => tx.put(key, [a, b]))
    expect(await list(id)).toEqual([a, b])
  })

  it('rechaza una copia demasiado grande en bytes y conserva todos los lunes al llenar los bloques', async () => {
    const { store, save, list } = archive()
    const id = 'perfil-1'
    const oversized = week()
    oversized.active.reason = 'á'.repeat(25_000)
    await expect(save(oversized)).rejects.toMatchObject({ status: 409 })
    const weeks = Array.from({ length: 48 }, (_, i) => week(id, shift(monday, i * 7)))
    for (const w of weeks) w.active.reason = 'á'.repeat(18_000)
    for (const snapshot of weeks) await save(snapshot)
    await save(weeks[0])
    const extra = week(id, shift(monday, 48 * 7))
    extra.active.reason = 'á'.repeat(18_000)
    await expect(save(extra)).rejects.toMatchObject({ status: 409 })
    expect(await list(id)).toEqual(weeks)
    await store.run(async tx => {
      // Las otras 51 claves representan el resto de la transacción de baja.
      for (let i = 0; i < 51; i++) await tx.get('otra:' + i)
      await eraseWeeks(tx, id)
    })
    expect(await list(id)).toEqual([])
  })
})
