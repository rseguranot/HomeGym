// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  displayWeight, JournalConflict, journalTrends, readJournal, readUnit, removeJournal, saveJournal,
  type JournalDay,
} from '../../src/progress/journal'
import { BodyJournal } from '../../src/ui/BodyJournal'

const today = '2027-01-05'
const first = '2026-12-31'
const day: JournalDay = {
  date: first, weight: { value: 150, unit: 'lb' },
  measures: { waist: 72, abdomen: 74, chest: 95, arms: 30, legs: 49 },
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.setSystemTime(new Date(2027, 0, 5, 12))
  localStorage.clear()
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
  }
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Bitácora por perfil en IndexedDB', () => {
  it('guarda por fecha, edita sin duplicar y elimina solo el registro seleccionado del titular', async () => {
    await saveJournal('a', 0, { date: today, measures: { chest: 96 } }, 22, today)
    await saveJournal('b', 0, day, 23, today)
    const input = { ...day, photo: 'omitir', profileId: 'b', notes: 'omitir' }
    const journal = await saveJournal('a', 1, input, 22, today)
    expect(journal.records).toStrictEqual([
      { ...day, adult: true }, { date: today, adult: true, measures: { chest: 96 } },
    ])
    expect(await readJournal('a')).toEqual(journal)
    await expect(saveJournal('a', 2, day, 22, today)).rejects.toThrow(/editarlo/)
    await expect(saveJournal('a', 2, { ...day, date: today }, 22, today, first)).rejects.toThrow(/editarlo/)
    const edit = { date: '2027-01-02', measures: { legs: 46 } }
    await saveJournal('a', 2, edit, 22, today, first)
    await expect(removeJournal('a', 3, first)).rejects.toThrow(/encontró/)
    expect(await removeJournal('a', 3, today)).toEqual({ revision: 4, records: [{ ...edit, adult: true }] })
    expect((await readJournal('b')).records).toEqual([{ ...day, adult: true }])
    expect(await readJournal('c')).toEqual({ revision: 0, records: [] })
  })

  it('rechaza entradas vacías, fechas futuras o imposibles, unidades y cantidades inválidas', async () => {
    for (const input of [
      { date: today }, { date: first, measures: {} }, { ...day, date: '2026-02-29' },
      { ...day, date: '2027-01-06' }, { ...day, measures: { waist: 0 } },
      { ...day, measures: { legs: -2 } }, { ...day, measures: { arms: NaN } },
      { ...day, weight: { value: Infinity, unit: 'kg' } }, { ...day, weight: { value: 50, unit: 'g' } },
      { ...day, weight: { value: 40, unit: 'lb' } }, { ...day, weight: { value: 501, unit: 'kg' } },
    ]) {
      await expect(saveJournal('a', 0, input as JournalDay, 20, today)).rejects.toThrow()
    }
    await expect(readJournal(' ')).rejects.toThrow(/perfil/)
    await expect(saveJournal('a', 0, day, 14, today)).rejects.toThrow(/edad/)
    expect(await readJournal('a')).toEqual({ revision: 0, records: [] })
  })

  it('evita que otra pestaña sobrescriba cambios o restaure un registro eliminado', async () => {
    const writes = await Promise.allSettled([day, { ...day, date: today }].map(input =>
      saveJournal('a', 0, input, 20, today)))
    expect(writes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(writes.find(result => result.status === 'rejected')?.reason).toBeInstanceOf(JournalConflict)
    const saved = await readJournal('a')
    const date = saved.records[0].date
    await removeJournal('a', saved.revision, date)
    await expect(saveJournal('a', saved.revision, day, 20, today, date)).rejects.toBeInstanceOf(JournalConflict)
    expect(await readJournal('a')).toEqual({ revision: 2, records: [] })
  })

  it('conserva el registro y su revisión si IndexedDB cancela la escritura', async () => {
    const initial = await saveJournal('a', 0, day, 25, today)
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key)
      this.transaction.abort()
      return request
    })
    await expect(removeJournal('a', 1, first)).rejects.toThrow()
    expect(await readJournal('a')).toEqual(initial)
  })

  it('agrupa cada dato por sus fechas, respeta unidades mixtas y distingue semana y mes al cambiar de año', async () => {
    await saveJournal('a', 0, day, 24, today)
    await saveJournal('a', 1, { date: '2027-01-03', weight: { unit: 'lb', value: 149 } }, 24, today)
    const { records } = await saveJournal('a', 2, {
      date: today, weight: { unit: 'kg', value: 68.0388555 }, measures: { waist: 71.5 },
    }, 24, today)
    expect(displayWeight(records[0], 'kg')).toBe(68.0388555)
    const trends = journalTrends(records, 24, 'lb', today)
    expect(trends).toEqual([
      { metric: 'weight', period: 'week', change: { from: '2027-01-03', to: today, delta: 1, direction: 'Subió' } },
      { metric: 'weight', period: 'month', change: { from: first, to: today, delta: 0, direction: 'Se mantuvo' } },
      { metric: 'waist', period: 'month', change: { from: first, to: today, delta: -0.5, direction: 'Bajó' } },
    ])
    expect(journalTrends(records, 24, 'kg', today)[0].change.delta).toBeCloseTo(0.45359237)
    expect(journalTrends(records, 24, 'kg', first)).toEqual([])
    expect(records[0].weight).toEqual(day.weight)
  })

  it('compara los últimos registros sin atribuirlos a semanas o meses sin datos', () => {
    const records = [{ ...day, date: '2024-02-29', adult: true }, { date: today, adult: true, measures: { arms: 31 } }]
    expect(journalTrends(records, 22, 'lb', today)).toEqual([
      { metric: 'arms', period: 'last', change: { from: '2024-02-29', to: today, delta: 1, direction: 'Subió' } },
    ])
  })

  it.each([15, 16, 17])('mantiene los datos de los %i años fuera de las comparaciones al cumplir 18', async age => {
    await saveJournal('a', 0, day, age, today)
    const teen = await saveJournal('a', 1, { ...day, date: today }, age, today)
    expect(journalTrends(teen.records, age, 'lb', today)).toEqual([])
    const edited = await saveJournal('a', 2, day, 18, today, first)
    expect(edited.records[0].adult).toBe(false)
    const adult = await saveJournal('a', 3, { ...day, date: '2027-01-06' }, 18, '2027-01-06')
    expect(journalTrends(adult.records, 18, 'kg', '2027-01-06')).toEqual([])
  })
})

const panel = (profileId = 'a', age = 25) => createElement(BodyJournal, { profileId, age })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const history = () => fireEvent.click(screen.getByText(/^Historial de peso y medidas/))

describe('Panel de Progreso', () => {
  it('permite registrar, cambiar la unidad, corregir solo una medida y confirmar el borrado', async () => {
    render(panel())
    await screen.findByText('Aún no tienes registros.')
    click('Registrar peso y medidas')
    click('Guardar registro')
    expect(await screen.findByRole('alert')).toHaveTextContent(/al menos una medida/)
    fill('Peso (lb)', '150')
    fill('Cintura (cm)', '71.5')
    click('Guardar registro')
    await screen.findByText('Registro guardado.')
    history()
    expect(screen.getByText(/Peso 150 lb/)).toHaveTextContent('Cintura 71.5 cm')
    localStorage.setItem('hg-demo-unit:a', 'kg')
    act(() => { window.dispatchEvent(new Event('homegym:unit')) })
    expect(screen.getByText(/Peso 68.04 kg/)).toBeVisible()
    click('Editar')
    expect(screen.getByLabelText('Peso (kg)')).toHaveValue(68.04)
    fill('Cintura (cm)', '72')
    click('Guardar registro')
    expect(await screen.findByText(/Cintura 72 cm/)).toBeVisible()
    expect((await readJournal('a')).records[0].weight).toEqual(day.weight)
    click('Eliminar')
    click('Cancelar')
    expect((await readJournal('a')).records).toHaveLength(1)
    click('Eliminar')
    click('Confirmar eliminación')
    await screen.findByText('Registro eliminado.')
    expect((await readJournal('a')).records).toEqual([])
  })

  it('descarta el editor anterior al cambiar de perfil y distingue la preferencia de cada titular', async () => {
    await saveJournal('a', 0, day, 25, today)
    localStorage.setItem('hg-demo-unit:a', 'kg')
    localStorage.setItem('hg-demo-unit:b', 'otra')
    const { rerender } = render(panel())
    await screen.findByText(/^Historial/)
    history()
    click('Editar')
    rerender(panel('b'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText(/68.04/)).not.toBeInTheDocument()
    await screen.findByText('Aún no tienes registros.')
    click('Registrar peso y medidas')
    expect(screen.getByLabelText('Peso (lb)')).toHaveValue(null)
    expect(readUnit('b')).toBe('lb')
    expect(readUnit('a')).toBe('kg')
  })

  it('limita los registros de adolescentes a la consulta individual y omite metas y tendencias', async () => {
    await saveJournal('a', 0, day, 17, today)
    await saveJournal('a', 1, { ...day, date: today, weight: { unit: 'kg', value: 65 } }, 17, today)
    render(panel('a', 17))
    await screen.findByText(/^Historial/)
    history()
    expect(document.body.textContent).not.toMatch(/150 lb|65 kg|Tendencias|metas|Subió|Bajó|Se mantuvo/i)
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver y editar' })[1])
    expect(screen.getByLabelText('Peso (lb)')).toHaveValue(150)
  })

  it('actualiza el historial al detectar una edición concurrente', async () => {
    render(panel())
    await screen.findByText('Aún no tienes registros.')
    click('Registrar peso y medidas')
    fill('Peso (lb)', '170')
    await saveJournal('a', 0, day, 25, today)
    click('Guardar registro')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('otra pestaña'))
    await screen.findByText(/^Historial/)
    history()
    expect(screen.getByText(/Peso 150 lb/)).toBeVisible()
  })

  it('conserva la unidad del formulario abierto si cambia la preferencia en otra pestaña', async () => {
    render(panel())
    await screen.findByText('Aún no tienes registros.')
    click('Registrar peso y medidas')
    fill('Peso (lb)', '160')
    localStorage.setItem('hg-demo-unit:a', 'kg')
    act(() => { window.dispatchEvent(new Event('storage')) })
    expect(screen.getByLabelText('Peso (lb)')).toHaveValue(160)
    click('Guardar registro')
    await screen.findByText('Registro guardado.')
    history()
    expect(screen.getByText('Peso 72.57 kg')).toBeVisible()
    expect((await readJournal('a')).records[0].weight).toEqual({ unit: 'lb', value: 160 })
  })

  it('muestra un error recuperable si el navegador bloquea el historial y usa libras por defecto', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('Acceso denegado') })
    vi.spyOn(IDBFactory.prototype, 'open').mockImplementationOnce(() => { throw new DOMException('Acceso denegado') })
    render(panel())
    expect(await screen.findByRole('alert')).toHaveTextContent(/abrir la bitácora/)
    expect(screen.queryByText('Aún no tienes registros.')).not.toBeInTheDocument()
    click('Volver a intentar')
    await screen.findByText('Aún no tienes registros.')
    click('Registrar peso y medidas')
    expect(screen.getByLabelText('Peso (lb)')).toHaveValue(null)
  })
})
