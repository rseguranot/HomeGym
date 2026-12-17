// @vitest-environment node
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { planner } from '../../src/data/planner'
import { example } from './example'

const openAna = () => planner.open('ana', 'ana@example.test')
const openJuan = () => planner.open('juan', 'juan@example.test')
const draft = async () => planner.apply(await openAna(), { type: 'generate', answers: example })

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Invitaciones y persistencia local', () => {
  it('se importa sin abrir la base y comunica la falta de almacenamiento en español', async () => {
    vi.stubGlobal('indexedDB', undefined)
    vi.resetModules()
    const { planner: offline } = await import('../../src/data/planner')
    expect(offline.profiles).toHaveLength(2)
    await expect(offline.restore()).rejects.toThrow(/almacenamiento/)
  })

  it('un correo distinto no consume la invitación ni cambia la sesión', async () => {
    expect(await planner.restore()).toBeNull()
    await expect(planner.open('ana', 'juan@example.test')).rejects.toThrow(/correo/)
    expect(await planner.restore()).toBeNull()
    const ana = await planner.open('ana', ' ANA@EXAMPLE.TEST ')
    expect(ana.profile.name).toBe('Ana')
    await expect(planner.open('juan', 'ana@example.test')).rejects.toThrow(/invitación/)
    expect(await planner.restore()).toEqual(ana)
    expect((await openJuan()).profile.name).toBe('Juan')
  })

  it('reanuda el paso exacto incluso al importar otra vez el adaptador', async () => {
    const first = await planner.apply(await openAna(), { type: 'save', answers: { age: 17 }, step: 1 })
    const second = await planner.apply(first, { type: 'save', answers: { gender: 'Femenino' }, step: 2 })
    vi.resetModules()
    const { planner: reopened } = await import('../../src/data/planner')
    expect(await reopened.restore()).toEqual(second)
    expect(second).toMatchObject({ answers: { age: 17, gender: 'Femenino' }, step: 2 })
    await reopened.logout()
    expect(await planner.restore()).toBeNull()
    await expect(planner.apply(second, { type: 'generate', answers: example })).rejects.toThrow(/sesión/)
    expect(await openAna()).toEqual(second)
  })

  it('mantiene planes, respuestas y revisiones separados aun con la misma semana', async () => {
    const ana = await draft()
    const juan = await openJuan()
    expect(juan.answers).toEqual({})
    expect(juan.draft).toBeUndefined()
    await expect(planner.apply(ana, { type: 'accept' })).rejects.toThrow(/sesión/)
    const other = await planner.apply(juan, {
      type: 'generate', answers: { ...example, gender: 'Masculino', diet: 'Vegana', days: [6] },
    })
    const breakfast = ana.draft!.days[0]!.meals[0]!
    expect(planner.alternatives(other, breakfast)).toEqual([])
    await expect(planner.apply(other, {
      type: 'replace', mealId: breakfast.id, title: 'Quinua con manzana',
    })).rejects.toThrow(/comida/)
    const accepted = await planner.apply(other, { type: 'accept' })
    expect(accepted.active?.profileId).toBe('juan')
    expect(await openAna()).toEqual(ana)
    const first = await planner.apply(ana, { type: 'accept' })
    expect(first.active?.profileId).toBe('ana')
    expect(await openJuan()).toEqual(accepted)
    expect(await openAna()).toEqual(first)
  })
})

describe('Revisión y activación de la primera semana', () => {
  it('al cambiar de semana mantiene la aceptada y usa el nuevo lunes solo para otro plan', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 0, 3, 23, 59))
    const accepted = await planner.apply(await draft(), { type: 'accept' })
    expect(accepted.active?.monday).toBe('2026-12-28')
    vi.setSystemTime(new Date(2027, 0, 4, 0, 1))
    expect(await planner.restore()).toEqual(accepted)
    expect(await openAna()).toEqual(accepted)
    const other = await planner.apply(await openJuan(), { type: 'generate', answers: example })
    expect(other.draft?.monday).toBe('2027-01-04')
    expect(await openAna()).toEqual(accepted)
  })

  it('modifica solo el horario y el desayuno elegidos, sin modificar la disponibilidad', async () => {
    const initial = await draft()
    const expected = structuredClone(initial.draft!)
    const session = expected.days[0]!.workout!
    const breakfast = expected.days[1]!.meals[0]!
    const updated = await planner.apply(initial, {
      type: 'reschedule', workoutId: session.id, time: '18:30',
    })
    session.time = '18:30'
    const choice = planner.alternatives(updated, breakfast)[0]!
    const final = await planner.apply(updated, {
      type: 'replace', mealId: breakfast.id, title: choice.title,
    })
    expected.days[1]!.meals[0] = choice
    expected.revision += 2
    expect(final.draft).toEqual(expected)
    expect(final.active).toBeUndefined()
    expect(final.answers).toEqual(example)
    expect(await planner.restore()).toEqual(final)
    expect(initial.draft!.days[0]!.workout!.time).toBe('07:30')
    expect(choice.title).not.toBe(breakfast.title)
    expect(choice.id).toBe(breakfast.id)
    expect((await planner.apply(final, { type: 'accept' })).active).toEqual(expected)
  })

  it('rechaza cambios obsoletos y la aceptación de una vista previa anterior', async () => {
    const first = await draft()
    const second = (await planner.restore())!
    const workoutId = first.draft!.days[0]!.workout!.id
    const changed = await planner.apply(first, { type: 'reschedule', workoutId, time: '21:00' })
    const meal = second.draft!.days[0]!.meals[0]!
    const alternative = planner.alternatives(second, meal)[0]!
    await expect(planner.apply(second, {
      type: 'replace', mealId: meal.id, title: alternative.title,
    })).rejects.toThrow(/Recarga/)
    await expect(planner.apply(second, { type: 'accept' })).rejects.toThrow(/Recarga/)
    expect(await planner.restore()).toEqual(changed)
    await planner.apply(changed, { type: 'accept' })
    await expect(planner.apply(second, { type: 'accept' })).rejects.toThrow(/Recarga/)
  })

  it('solo uno de dos cambios simultáneos sobre la misma revisión se confirma', async () => {
    const initial = await draft()
    const workoutId = initial.draft!.days[0]!.workout!.id
    const results = await Promise.allSettled(['10:30', '21:00'].map(time =>
      planner.apply(initial, { type: 'reschedule', workoutId, time }),
    ))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
    expect((await planner.restore())?.revision).toBe(initial.revision + 1)
  })

  it('dos aceptaciones concurrentes y una recarga conservan una sola semana inmutable', async () => {
    const first = await draft()
    const second = (await planner.restore())!
    const [left, right] = await Promise.all([
      planner.apply(first, { type: 'accept' }),
      planner.apply(second, { type: 'accept' }),
    ])
    expect(right).toEqual(left)
    expect(left.draft).toBeUndefined()
    expect(left.active).toEqual(first.draft)
    expect(left.revision).toBe(first.revision + 1)
    expect(await planner.apply(left, { type: 'accept' })).toEqual(left)
    await expect(planner.apply(left, { type: 'generate', answers: example })).rejects.toThrow(/activo/)
    await expect(planner.apply(left, {
      type: 'reschedule', workoutId: left.active!.days[0]!.workout!.id, time: '08:00',
    })).rejects.toThrow(/activo/)
    expect(await planner.restore()).toEqual(left)
  })

  it('revierte una escritura interrumpida y permite reintentar la aceptación', async () => {
    const initial = await draft()
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key)
      this.transaction.abort()
      return request
    })
    await expect(planner.apply(initial, { type: 'accept' })).rejects.toThrow(/datos locales/)
    expect(await planner.restore()).toEqual(initial)
    expect((await planner.apply(initial, { type: 'accept' })).active).toEqual(initial.draft)
  })

  it('rechaza ajustes incompatibles y nunca escribe un borrador alterado por el cliente', async () => {
    const opening = await openAna()
    await expect(planner.apply(opening, { type: 'accept' })).rejects.toThrow(/cuestionario/)
    const saved = await planner.apply(opening, {
      type: 'generate', answers: { ...example, diet: 'Vegana', allergies: ['Huevo'] },
    })
    const copy = structuredClone(saved)
    const day = copy.draft!.days[0]!
    day.meals[0]!.title = 'Huevos con tomate'
    copy.answers.allergies = ['Ninguna']
    copy.answers.diet = 'Variada'
    await expect(planner.apply(copy, {
      type: 'replace', mealId: day.meals[0]!.id, title: 'Huevos con tomate',
    })).rejects.toThrow(/compatible/)
    await expect(planner.apply(saved, {
      type: 'reschedule', workoutId: day.workout!.id, time: '24:00',
    })).rejects.toThrow(/hora/)
    await expect(planner.apply(saved, {
      type: 'reschedule', workoutId: 'desconocido', time: '18:00',
    })).rejects.toThrow(/sesión/)
    expect(await planner.restore()).toEqual(saved)
    expect((await planner.apply(copy, { type: 'accept' })).active).toEqual(saved.draft)
  })
})
