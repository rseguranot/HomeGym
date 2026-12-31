// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountResult, AccountView } from '../../src/contracts/accounts'
import { emptyDiary, reviewMeal, type FoodDiary, type FoodProfile, type MealDraft } from '../../src/food'
import { diaryStore } from '../../src/food/diary-store'
import { withLocalMeals } from '../../src/integration/food-export'
import { AccountPanel } from '../../src/ui/accounts/AccountPanel'
import { first, second } from '../food/fixtures'

vi.mock('../../src/data/accountClient', () => ({ laboratory: true }))

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const profile = { id: first.id, name: 'Eva', email: 'eva@example.test' }
const snapshot = { profile, revision: 1, answers: {}, step: 0 }
const session: AccountView = {
  name: profile.name, email: profile.email, status: 'active', role: 'admin', snapshot,
  family: {
    id: 'familia', name: 'Familia de prueba', households: [{ id: first.householdId, name: 'Casa' }],
    members: [
      { id: first.id, name: profile.name, householdId: first.householdId, role: 'admin' },
      { id: second.id, name: 'Familiar ficticio', householdId: first.householdId, role: 'member' },
    ],
  },
}
const exported = {
  role: session.role, status: session.status, snapshot,
  workouts: [{ profileId: first.id, workoutId: 'ejemplo' }], memories: [{ text: 'Ejemplo' }],
}
const result: AccountResult = { view: session, exported }

function draft(person: FoodProfile, title: string): MealDraft {
  return {
    id: 'misma-clave', profileId: person.id, date: '2026-12-14', slot: 'Desayuno', source: 'text',
    title, portions: 1, estimatedKcal: 100, ingredientsVerified: true,
    ingredients: [{ ingredient: 'manzana', quantity: 1, unit: 'unidad' }],
  }
}

async function save(person: FoodProfile, title: string) {
  const review = reviewMeal(emptyDiary(person.id), person, draft(person, title))
  return diaryStore.confirm(person, review, true)
}

function downloads() {
  const create = vi.fn<(file: Blob) => string>(() => 'blob:prueba')
  const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create
    static revokeObjectURL = revoke
  })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  return { create, revoke, click }
}

describe('Descarga privada de comidas del laboratorio', () => {
  it('añade solo la versión confirmada del titular y conserva los datos del servidor', async () => {
    const before = structuredClone(result)
    await save(second, 'Comida de otro perfil')
    const saved = await save(first, 'Registro inicial')
    const correction = reviewMeal(saved, first, {
      ...draft(first, 'Registro corregido'), estimatedKcal: 80,
    }, 'edit')
    await diaryStore.confirm(first, correction, true)
    await diaryStore.confirm(first, correction, true)
    const read = vi.spyOn(diaryStore, 'read')
    const file = await withLocalMeals(session, result)
    expect(read).toHaveBeenCalledExactlyOnceWith(first.id)
    expect(file).toEqual({
      ...exported,
      localMeals: [{
        id: 'misma-clave', profileId: first.id, date: '2026-12-14', slot: 'Desayuno',
        source: 'text', title: 'Registro corregido', portions: 1, estimatedKcal: 80,
        ingredients: [{ ingredient: 'manzana', quantity: 1, unit: 'unidad' }],
      }],
    })
    expect(result).toEqual(before)
  })

  it('deja intacta la exportación sin ingestas, con una revisión cancelada y tras eliminar', async () => {
    await save(second, 'Otro diario')
    const pending = reviewMeal(emptyDiary(first.id), first, draft(first, 'Pendiente'))
    await diaryStore.confirm(first, pending, false)
    expect(await withLocalMeals(session, result)).toEqual(exported)
    const saved = await diaryStore.confirm(first, pending, true)
    await diaryStore.remove(first.id, pending.draft.id, saved.revision)
    expect(await withLocalMeals(session, result)).toEqual(exported)
  })

  it.each(['inactive', 'needsFamily'] as const)('mantiene la descarga sin leer diarios en estado %s', async status => {
    const view = { status, name: profile.name, email: profile.email, role: session.role }
    const data = { ...exported, status }
    const read = vi.spyOn(diaryStore, 'read')
    expect(await withLocalMeals(view, { view, exported: data })).toEqual(data)
    expect(read).not.toHaveBeenCalled()
  })

  it('no consulta IndexedDB si difieren la sesión, la cuenta devuelta o el archivo', async () => {
    const read = vi.spyOn(diaryStore, 'read')
    const other = { ...snapshot, profile: { ...profile, id: second.id } }
    const changed = { ...session, snapshot: other }
    const different = { ...exported, snapshot: other }
    const cases: [AccountView, AccountResult][] = [
      [changed, result],
      [session, { ...result, view: changed }],
      [session, { ...result, exported: different }],
      [session, { view: changed, exported: different }],
      [session, { ...result, view: { ...session, email: 'otro@example.test' } }],
      [session, { ...result, view: { ...session, status: 'inactive' } }],
      [{ ...session, snapshot: undefined }, result],
      [session, { view: session }],
      [session, { ...result, exported: { ...exported, localMeals: ['ajeno'] } }],
      [session, { ...result, exported: { ...exported, pendingMeals: ['ajeno'] } }],
    ]
    for (const [view, response] of cases) {
      await expect(withLocalMeals(view, response)).rejects.toThrow(/titular/)
    }
    expect(read).not.toHaveBeenCalled()
  })

  it('interrumpe la descarga ante un diario o una ingesta de otro perfil', async () => {
    const foreign = await save(second, 'Otro diario')
    vi.spyOn(diaryStore, 'read').mockResolvedValueOnce(foreign)
      .mockResolvedValueOnce({ ...foreign, profileId: first.id })
    await expect(withLocalMeals(session, result)).rejects.toThrow(/titular/)
    await expect(withLocalMeals(session, result)).rejects.toThrow(/titular/)
  })

  it('omite campos ajenos al registro incluso si aparecen en el almacenamiento local', async () => {
    const diary = await save(first, 'Registro propio')
    const [meal] = diary.entries
    const extra = {
      ...meal, transcript: 'dato ajeno', image: 'dato ajeno',
      ingredients: [{ ...meal.ingredients[0], note: 'dato ajeno' }],
    }
    vi.spyOn(diaryStore, 'read').mockResolvedValueOnce({ ...diary, entries: [extra] })
    const file = await withLocalMeals(session, result)
    expect(file).toHaveProperty('localMeals.0.title', 'Registro propio')
    expect(JSON.stringify(file)).not.toContain('dato ajeno')
  })

  it('descarga el JSON local sin enviar comidas al servidor ni mostrar el contenido en el panel', async () => {
    await save(first, 'Comida privada')
    const send = vi.fn().mockResolvedValue(result)
    const { create, revoke, click } = downloads()
    render(createElement(AccountPanel, { view: session, send, logout: vi.fn() }))
    fireEvent.click(screen.getByRole('button', { name: 'Descargar mi historial' }))
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:prueba'))
    expect(click).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'export' })
    const file = JSON.parse(await create.mock.calls[0][0].text())
    expect(file).toMatchObject({ ...exported, localMeals: [{ title: 'Comida privada' }] })
    expect(document.body.textContent).not.toContain('Comida privada')
  })

  it('cancela la descarga si cambia el perfil durante la lectura aunque coincida el correo', async () => {
    let resolve!: (diary: FoodDiary) => void
    const pending = new Promise<FoodDiary>(done => { resolve = done })
    const read = vi.spyOn(diaryStore, 'read').mockReturnValueOnce(pending)
    const { create, click } = downloads()
    const props = { send: vi.fn().mockResolvedValue(result), logout: vi.fn() }
    const panel = render(createElement(AccountPanel, { ...props, view: session }))
    fireEvent.click(screen.getByRole('button', { name: 'Descargar mi historial' }))
    await waitFor(() => expect(read).toHaveBeenCalledOnce())
    const changed = { ...session, snapshot: { ...snapshot, profile: { ...profile, id: second.id } } }
    panel.rerender(createElement(AccountPanel, { ...props, view: changed }))
    await act(async () => resolve(emptyDiary(first.id)))
    expect(create).not.toHaveBeenCalled()
    expect(click).not.toHaveBeenCalled()
  })
})
