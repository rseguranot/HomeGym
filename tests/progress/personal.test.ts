import { describe, expect, it } from 'vitest'
import {
  comparePhotos, personalProgress, recordEntry, type Entry, type ProgressData,
} from '../../src/progress'
import { a, account, b, c, other, session, today, weight } from './fixtures'

describe('Progreso personal', () => {
  it('asigna el titular autenticado y no persiste campos extra', () => {
    const incoming = { ...weight(b, today, 30), note: 'privado', familyId: other.familyId }
    expect(recordEntry(account(c), today, incoming)).toEqual(weight(c, today, 30))
  })

  it.each<Entry>([
    weight(a, '2026-02-29', 100), weight(a, '2026-12-17', 100), weight(a, today, NaN),
    weight(a, today, 0), weight(a, today, Infinity), weight(a, today, 100, 'g' as 'kg'),
    { kind: 'measurement', part: 'chest', date: today, cm: -1 },
    { kind: 'photo', photoId: '   ', date: today },
  ])('rechaza registros inválidos %#', entry => {
    expect(() => recordEntry(account(), today, entry)).toThrow('Registro')
  })

  it('reúne eventos ordenados y corrige el mismo día sin modificar el origen ni rellenar huecos', () => {
    const data: ProgressData = {
      entries: [
        weight(a, today, 40, 'kg'), weight(a, '2025-12-05', 125), weight(a, '2026-11-29', 110),
        weight(a, '2026-12-08', 105), weight(a, today, 49.8951607, 'kg'),
        weight(other, today, 777), weight(c, today, 555), weight(a, '2026-12-17', 888),
        { ...a, kind: 'measurement', part: 'arms', date: '2026-12-14', cm: 28 },
        { ...a, kind: 'photo', date: '2026-12-15', photoId: 'privada' },
      ],
      sessions: [session(a, '2026-12-09', 'w'), session(b, today, 'x')],
      medals: [{ ...a, category: 'activity', date: '2026-12-13' }],
    }
    const original = structuredClone(data)
    const week = personalProgress(account(), data, today, { unit: 'lb' })
    const month = personalProgress(account(), data, today, { period: 'month', unit: 'lb' })
    const year = personalProgress(account(), data, today, { period: 'year' })
    expect(week.timeline.map(item => item.kind)).toEqual([
      'weight', 'weight', 'weight', 'session', 'medal', 'measurement', 'photo', 'weight',
    ])
    expect(month.timeline).toEqual(week.timeline)
    expect(week.chart.weight).toEqual([{ date: today, value: 110 }])
    expect(month.chart.weight).toEqual([{ date: '2026-12-08', value: 105 }, { date: today, value: 110 }])
    expect(year.chart.weight).toHaveLength(3)
    expect(year.chart.weight[0].value).toBeCloseTo(49.8951607, 7)
    expect(week.comparisons.weekly).toEqual({ from: '2026-12-08', to: today, delta: 5, direction: 'Subió' })
    expect(week.comparisons.monthly).toEqual({ from: '2026-11-29', to: today, delta: 0, direction: 'Se mantuvo' })
    const past = personalProgress(account(), data, today, { period: 'year', anchor: '2025-01-01' })
    expect(past.chart.weight.map(point => point.date)).toEqual(['2025-12-05'])
    expect(past.timeline).toEqual(year.timeline)
    expect(data).toEqual(original)
  })

  it('respeta días intercalares, enero y semanas que cruzan de año', () => {
    const records = { entries: [
      weight(a, '2024-02-29', 10), weight(a, '2024-12-30', 20), weight(a, '2025-01-01', 15),
    ] }
    const result = personalProgress(account(), records, '2025-01-01', { unit: 'lb' })
    expect(result.chart.from).toBe('2024-12-30')
    expect(result.chart.weight).toHaveLength(2)
    expect(result.comparisons.weekly).toBeNull()
    expect(result.comparisons.monthly?.delta).toBe(-5)
    expect(result.timeline[0].date).toBe('2024-02-29')
    expect(personalProgress(account(), records, today).comparisons.monthly).toBeNull()
  })

  it('compara cada zona con su última referencia del mes anterior, sin completar las que falten', () => {
    const data: ProgressData = { entries: [
      { ...a, kind: 'measurement', date: '2026-11-14', part: 'waist', cm: 79 },
      { ...a, kind: 'measurement', date: '2026-11-30', part: 'waist', cm: 77 },
      { ...a, kind: 'measurement', date: today, part: 'waist', cm: 76 },
      { ...a, kind: 'measurement', date: today, part: 'abdomen', cm: 80 },
      { ...b, kind: 'measurement', date: '2026-11-30', part: 'abdomen', cm: 72 },
      { ...other, kind: 'measurement', date: today, part: 'legs', cm: 48 },
    ] }
    const result = personalProgress(account(), data, today)
    expect(result.chart.measurements.map(item => item.part)).toEqual(['waist', 'abdomen', 'chest', 'arms', 'legs'])
    expect(result.chart.measurements.map(item => item.cm.length)).toEqual([1, 1, 0, 0, 0])
    expect(result.comparisons.measurements.map(item => item.cm)).toEqual([
      { from: '2026-11-30', to: today, delta: -1, direction: 'Bajó' }, null, null, null, null,
    ])
  })

  it('limita ambas fotos a su titular, incluso ante un administrador', () => {
    const first = '2026-11-15'
    const data: ProgressData = { entries: [
      { ...c, kind: 'photo', date: first, photoId: 'uno' },
      { ...c, kind: 'photo', date: today, photoId: 'dos' },
      { ...a, kind: 'photo', date: first, photoId: 'tres' },
      { ...other, kind: 'photo', date: today, photoId: 'cuatro' },
    ] }
    expect(comparePhotos(account(c), data, today, first, today)).toEqual({
      before: { date: first, photoId: 'uno' }, after: { date: today, photoId: 'dos' },
    })
    expect(comparePhotos(account(), data, today, first, today)).toBeNull()
    expect(comparePhotos(account(c), data, today, today, first)).toBeNull()
    expect(personalProgress(account(b), data, today).timeline).toEqual([])
  })

  it('ofrece avisos optativos por semana o mes, solo si falta el registro personal', () => {
    const reminders = { weight: true, measurements: true, photos: true }
    const off = { weight: false, measurements: false, photos: false }
    expect(personalProgress(account(), {}, today).due).toEqual(off)
    const data: ProgressData = { entries: [
      weight(a, '2026-12-13', 90), weight(b, today, 90),
      { ...a, kind: 'photo', date: '2026-12-01', photoId: 'referencia' },
    ] }
    expect(personalProgress(account(), data, today, { reminders }).due)
      .toEqual({ weight: true, measurements: true, photos: false })
    expect(personalProgress(account(), data, '2027-01-01', { reminders }).due).toEqual(reminders)
  })
})
