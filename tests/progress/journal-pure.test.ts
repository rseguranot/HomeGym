import { describe, expect, it } from 'vitest'
import { deleteJournalDay, editJournal, journalTrends, type Journal, type JournalDay } from '../../src/progress/journal'

const today = '2024-03-01'
const leapDay = '2024-02-29'
const empty: Journal = Object.freeze({ revision: 0, records: Object.freeze([]) })
const day: JournalDay = { date: leapDay, weight: { value: 150, unit: 'lb' }, measures: { waist: 82 } }

describe('Reglas de la bitácora sin almacenamiento', () => {
  it('crea, ordena, cambia de fecha y borra con un solo incremento por operación', () => {
    const first = editJournal(empty, { date: today, measures: { arms: 31 } }, 24, today)
    const second = editJournal(first, day, 24, today)
    expect(second).toStrictEqual({ revision: 2, records: [{ ...day, adult: true }, ...first.records] })
    const copy = structuredClone(second)
    const replacement = { date: '2024-02-28', measures: { legs: 46 } }
    const moved = editJournal(second, replacement, 24, today, today)
    expect(moved).toStrictEqual({
      revision: 3, records: [{ ...replacement, adult: true }, { ...day, adult: true }],
    })
    const remaining = deleteJournalDay(moved, leapDay)
    expect(remaining).toStrictEqual({ revision: 4, records: [{ ...replacement, adult: true }] })
    expect(deleteJournalDay(remaining, replacement.date)).toStrictEqual({ revision: 5, records: [] })
    expect(second).toEqual(copy)
    expect(moved.records).toHaveLength(2)
    expect(remaining.records).toHaveLength(1)
  })

  it('conserva solo los campos permitidos y calcula la mayoría de edad con la edad recibida', () => {
    const input = {
      date: today, weight: { unit: 'kg' as const, value: 70, note: 'omitir' },
      measures: { chest: 90, other: 25 }, adult: true, photo: 'omitir', profileId: 'otro', revision: 100,
    }
    const result = editJournal(empty, input, 17, today)
    input.weight.value = 71
    input.measures.chest = 91
    expect(result).toStrictEqual({
      revision: 1, records: [{ date: today, weight: { unit: 'kg', value: 70 }, measures: { chest: 90 }, adult: false }],
    })
  })

  it('una corrección posterior a los 18 conserva la privacidad de los registros de adolescencia', () => {
    const teen = editJournal(empty, day, 15, today)
    const corrected = editJournal(teen, { ...day, date: '2024-02-28' }, 18, today, leapDay)
    const adult = editJournal(corrected, { ...day, date: today }, 18, today)
    expect(adult.records.map(record => record.adult)).toEqual([false, true])
    expect(journalTrends(adult.records, 18, 'lb', today)).toEqual([])
  })

  it('permite reemplazar el mismo día, pero rechaza duplicados y fechas originales inexistentes', () => {
    const initial = editJournal(empty, day, 24, today)
    const current = editJournal(initial, { date: today, measures: { arms: 30 } }, 24, today)
    const before = structuredClone(current)
    expect(() => editJournal(current, day, 24, today)).toThrow(/Ya hay un registro/)
    expect(() => editJournal(current, day, 24, today, today)).toThrow(/Ya hay un registro/)
    expect(() => editJournal(current, day, 24, today, '2024-02-28')).toThrow(/No se encontró/)
    expect(() => deleteJournalDay(current, '2024-02-28')).toThrow(/No se encontró/)
    const replacement: JournalDay = { date: leapDay, weight: { unit: 'kg', value: 65 } }
    const updated = editJournal(current, replacement, 24, today, leapDay)
    expect(updated).toStrictEqual({
      revision: 3, records: [{ ...replacement, measures: {}, adult: true }, current.records[1]],
    })
    expect(current).toEqual(before)
  })

  it('rechaza edades, fechas, unidades y cantidades inválidas sin consumir la revisión', () => {
    const current = editJournal(empty, day, 22, today)
    for (const age of [14, 17.5, NaN, 111]) {
      expect(() => editJournal(current, day, age, today, leapDay)).toThrow(/edad/)
    }
    expect(() => editJournal(current, day, 22, '2024-02-30', leapDay)).toThrow(/fecha válida/)
    for (const input of [
      { date: today }, { ...day, date: '2023-02-29' }, { ...day, date: '2024-03-02' },
      { ...day, date: '0000-01-01' }, { ...day, measures: { waist: 0 } },
      { ...day, measures: { arms: Infinity } }, { ...day, weight: { value: 50, unit: 'g' } },
      { ...day, weight: { value: 40, unit: 'lb' } }, { ...day, weight: { value: 501, unit: 'kg' } },
    ]) {
      expect(() => editJournal(current, input as JournalDay, 22, today, leapDay)).toThrow()
    }
    expect(current).toStrictEqual({ revision: 1, records: [{ ...day, adult: true }] })
  })
})
