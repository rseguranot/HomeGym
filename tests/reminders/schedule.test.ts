import { describe, expect, it } from 'vitest'
import type { Answers, Snapshot } from '../../src/contracts'
import { generatePlan } from '../../src/domain/plan'
import { planReminders, reconcileReminders, type ReminderInput } from '../../src/reminders'
import { example } from '../domain/example'

const profile = { id: 'ana', name: 'Ana', email: 'ana@example.test' }
const week = new Date(2024, 0, 1, 12)

function setup(changes: Partial<Answers> = {}, date = week) {
  const active = generatePlan(profile.id, { ...example, ...changes }, 1, date)
  return {
    enabled: true, snapshot: { profile, active },
    now: { date: '2023-12-31', time: '00:00' },
  } satisfies ReminderInput
}

describe('Avisos locales del plan activo', () => {
  it('omite los avisos dentro del silencio nocturno y cancela los que estaban programados', () => {
    const input = { ...setup({ days: [0], time: '00:05' }), nextWeekReady: true,
      mealTimes: { Desayuno: '07:00', Cena: '22:00' } }
    const before = planReminders(input)
    const muted = { ...input, quietHours: { start: '22:00', end: '07:00' } }
    const remaining = before.filter(reminder => reminder.kind === 'weekly' || reminder.time === '07:00')
    expect(remaining).toHaveLength(8)
    expect(reconcileReminders(muted, before)).toEqual({
      cancel: before.filter(reminder => !remaining.includes(reminder)).map(reminder => reminder.key).sort(),
      schedule: [], next: remaining,
    })
    expect(reconcileReminders(input, remaining).schedule).toEqual(before.filter(reminder => !remaining.includes(reminder)))
    expect(before[0]).toMatchObject({ kind: 'workout', date: '2023-12-31', time: '23:50' })
  })

  it('mantiene los avisos fuera de un intervalo diurno y aplica sus límites en hora local', () => {
    const input = { ...setup(), nextWeekReady: true,
      quietHours: { start: '12:00', end: '17:00' },
      mealTimes: { Desayuno: '11:59', Almuerzo: '12:00', 'Merienda de la tarde': '16:59', Cena: '17:00' } }
    expect([...new Set(planReminders(input).map(reminder => reminder.time))]).toEqual(['07:15', '11:59', '17:00'])
  })

  it.each([
    ['00:00', '2023-12-31', '23:45', '12:00 AM'],
    ['00:05', '2023-12-31', '23:50', '12:05 AM'],
    ['00:14', '2023-12-31', '23:59', '12:14 AM'],
    ['00:15', '2024-01-01', '00:00', '12:15 AM'],
    ['01:03', '2024-01-01', '00:48', '1:03 AM'],
    ['23:59', '2024-01-01', '23:44', '11:59 PM'],
  ])('anticipa 15 minutos la sesión del lunes a las %s', (time, date, expected, label) => {
    const input = setup({ days: [0], time })
    const reminders = planReminders(input)
    expect(reminders).toHaveLength(1)
    expect(reminders[0]).toMatchObject({ kind: 'workout', profileId: profile.id, date, time: expected })
    expect(reminders[0]!.body).toContain('a las ' + label)
  })

  it.each([
    [2027, '2027-02-28'], [2028, '2028-02-29'],
  ] as const)('respeta el fin de febrero en %i', (year, date) => {
    const march = new Date(year, 2, 1, 12)
    const input = setup({ days: [(march.getDay() + 6) % 7], time: '00:03' }, march)
    expect(planReminders(input)[0]).toMatchObject({ date, time: '23:48' })
  })

  it('sin preferencias de comidas solo recuerda las tres sesiones y no modifica las entradas', () => {
    const input = setup()
    const original = structuredClone(input)
    const first = planReminders(input)
    expect(first.map(item => [item.kind, item.date, item.time])).toEqual([
      ['workout', '2024-01-01', '07:15'], ['workout', '2024-01-03', '07:15'],
      ['workout', '2024-01-05', '07:15'],
    ])
    expect(input).toEqual(original)
    const reordered = structuredClone(input)
    reordered.snapshot.active.revision++
    reordered.snapshot.active.days.reverse()
    expect(planReminders(reordered)).toEqual(first)
    expect(reconcileReminders(reordered, first)).toEqual({ cancel: [], schedule: [], next: first })
  })

  it('espera que la siguiente semana esté lista y admite otra hora de domingo sin duplicados', () => {
    const input = { ...setup(), nextWeekReady: true }
    const first = planReminders(input)
    expect(first.filter(item => item.kind === 'weekly')).toEqual([
      expect.objectContaining({ date: '2024-01-07', time: '17:00' }),
    ])
    const weekly = first.find(item => item.kind === 'weekly')!
    const changed = reconcileReminders({ ...input, sundayTime: '18:25' }, first)
    expect(changed.cancel).toEqual([weekly.key])
    expect(changed.schedule).toEqual([{ ...weekly, time: '18:25' }])
    expect(reconcileReminders({ ...input, nextWeekReady: false }, first).cancel).toEqual([weekly.key])
    expect(reconcileReminders({ ...input, deliveredKeys: [weekly.key] }, first).next).not.toContainEqual(weekly)
  })

  it('el domingo se calcula desde el lunes del plan aunque cambie el año', () => {
    const input = setup({ days: [6], time: '17:15' }, new Date(2027, 0, 1, 12))
    const result = planReminders({ ...input, nextWeekReady: true })
    expect(result.map(item => item.kind).sort()).toEqual(['weekly', 'workout'])
    expect(result.every(item => item.date === '2027-01-03' && item.time === '17:00')).toBe(true)
    expect(new Set(result.map(item => item.key)).size).toBe(2)
  })

  it('incluye el minuto actual, omite el pasado y no repite un aviso ya entregado', () => {
    const input = setup({ time: '00:02', days: [0, 1] })
    const first = planReminders(input)
    const now = { date: '2023-12-31', time: '23:47' }
    expect(planReminders({ ...input, now })).toEqual(first)
    expect(planReminders({ ...input, now, deliveredKeys: [first[0]!.key] })).toEqual(first.slice(1))
    expect(planReminders({ ...input, now: { ...now, time: '23:48' } })).toEqual(first.slice(1))
  })
})

describe('Comidas opcionales y registro de consumo', () => {
  it('programa las franjas elegidas incluso en descansos e incluye el plato de cada día', () => {
    const input = { ...setup(), mealTimes: { Desayuno: '08:00', 'Merienda de la tarde': '16:20' } }
    const meals = planReminders(input).filter(item => item.kind === 'meal')
    expect(meals).toHaveLength(14)
    for (const [i, day] of input.snapshot.active.days.entries()) {
      expect(meals[2 * i]).toMatchObject({
        date: day.date, time: '08:00', title: 'Desayuno', body: day.meals[0]!.title,
      })
      expect(meals[2 * i + 1]).toMatchObject({
        date: day.date, time: '16:20', title: 'Merienda de la tarde', body: day.meals[3]!.title,
      })
    }
  })

  it('confirma una franja por perfil y fecha, aunque el plato registrado tenga otro identificador', () => {
    const input = { ...setup(), mealTimes: { Desayuno: '08:00', Cena: '20:00' } }
    const previous = planReminders(input)
    const entry = { profileId: profile.id, date: '2024-01-02', slot: 'Desayuno', id: 'otro-plato' }
    const confirmedMeals = [entry, entry, { ...entry, profileId: 'juan', date: '2024-01-03' }]
    const result = reconcileReminders({ ...input, confirmedMeals }, previous)
    const breakfast = previous.find(item => item.title === entry.slot && item.date === entry.date)!
    expect(result.cancel).toEqual([breakfast.key])
    expect(result.schedule).toHaveLength(0)
    expect(result.next).toEqual(previous.filter(item => item.key !== breakfast.key))
    expect(reconcileReminders(input, result.next).schedule).toEqual([breakfast])
  })

  it('actualiza el plato sugerido y la hora por separado sin duplicar ni repetir una franja entregada', () => {
    const input = { ...setup(), mealTimes: { Cena: '20:00' } }
    const previous = planReminders(input)
    const dinner = previous.find(item => item.kind === 'meal')!
    input.snapshot.active.days[0]!.meals[4]!.title = 'Sopa de verduras'
    const changed = reconcileReminders(input, previous)
    expect(changed.cancel).toEqual([dinner.key])
    expect(changed.schedule).toEqual([{ ...dinner, body: 'Sopa de verduras' }])
    const rescheduled = reconcileReminders({
      ...input, mealTimes: { Cena: '20:15' }, deliveredKeys: [dinner.key],
    }, changed.next)
    expect(rescheduled.schedule).toHaveLength(6)
    expect(rescheduled.schedule.every(item => item.key !== dinner.key && item.time === '20:15')).toBe(true)
    expect(reconcileReminders({ ...input, mealTimes: {} }, rescheduled.next).cancel).toHaveLength(6)
  })

  it('distingue las cinco franjas si coinciden todas las horas', () => {
    const input = setup()
    const mealTimes = Object.fromEntries(input.snapshot.active.days[0]!.meals.map(meal => [meal.slot, '07:15']))
    const result = planReminders({ ...input, mealTimes, nextWeekReady: true })
    expect(result).toHaveLength(39)
    expect(new Set(result.map(item => item.key)).size).toBe(39)
  })
})

describe('Cambios de agenda', () => {
  it('cancela la sesión original al moverla a otro día y conserva el resto de los avisos', () => {
    const input = { ...setup(), mealTimes: { Almuerzo: '12:30' }, nextWeekReady: true }
    const first = planReminders(input)
    const [monday, tuesday] = input.snapshot.active.days
    tuesday!.workout = { ...monday!.workout!, time: '00:10' }
    delete monday!.workout
    const changed = reconcileReminders(input, first)
    expect(changed.cancel).toEqual([first[0]!.key])
    expect(changed.schedule).toEqual([expect.objectContaining({
      date: '2024-01-01', time: '23:55', kind: 'workout',
    })])
    expect(changed.schedule[0]!.key).not.toBe(first[0]!.key)
    expect(reconcileReminders(input, changed.next)).toEqual({ cancel: [], schedule: [], next: changed.next })
    delete tuesday!.workout
    expect(reconcileReminders(input, changed.next).cancel).toEqual([changed.schedule[0]!.key])
  })

  it('elimina el aviso al adelantar la sesión a un horario ya pasado', () => {
    const input = { ...setup(), now: { date: '2024-01-01', time: '07:00' } }
    const previous = planReminders(input)
    input.snapshot.active.days[0]!.workout!.time = '07:10'
    expect(reconcileReminders(input, previous)).toEqual({
      cancel: [previous[0]!.key], schedule: [], next: previous.slice(1),
    })
  })

  it('al desactivar avisos o tener solo un borrador cancela exclusivamente los del perfil actual', () => {
    const input = { ...setup(), nextWeekReady: true, mealTimes: { Cena: '18:30' } }
    const previous = planReminders(input)
    const another = structuredClone(input)
    another.snapshot.profile.id = 'juan'
    another.snapshot.active.profileId = 'juan'
    const other = planReminders(another)
    const mixed = [...previous, ...other]
    expect(new Set(mixed.map(item => item.key)).size).toBe(mixed.length)
    const draft: Snapshot = { profile, answers: {}, step: 0, revision: 1, draft: input.snapshot.active }
    const cancelled = { cancel: previous.map(item => item.key).sort(), schedule: [], next: [] }
    expect(reconcileReminders({ ...input, enabled: false }, mixed)).toEqual(cancelled)
    expect(reconcileReminders({ ...input, snapshot: draft }, mixed)).toEqual(cancelled)
    expect(reconcileReminders(another, mixed)).toEqual({ cancel: [], schedule: [], next: other })
  })

  it('rechaza un plan ajeno, un lunes incorrecto y fechas u horas inválidas', () => {
    const input = setup()
    expect(() => planReminders({ ...input, now: { date: '2024-02-30', time: '08:00' } })).toThrow(/fecha/)
    expect(() => planReminders({ ...input, mealTimes: { Cena: '24:00' } })).toThrow(/hora/)
    expect(() => planReminders({ ...input, nextWeekReady: true, sundayTime: '18:60' })).toThrow(/hora/)
    input.snapshot.active.days[0]!.workout!.time = '7:15'
    expect(() => planReminders(input)).toThrow(/hora/)
    input.snapshot.active.monday = '2024-01-02'
    expect(() => planReminders(input)).toThrow(/lunes/)
    input.snapshot.active.profileId = 'juan'
    expect(() => planReminders(input)).toThrow(/perfil/)
  })
})

describe('Seguimiento voluntario de adultos', () => {
  const input = { ...setup(), now: { date: '2024-01-05', time: '08:00' } }
  const journal = { profileId: 'ana', age: 22, weight: true, measures: true, records: [] }
  function check(prefs?: ReminderInput['journal']) {
    return planReminders({ ...input, journal: prefs }).filter(r => ['weight', 'measures'].includes(r.kind))
  }
  it('solo recuerda al titular adulto que lo pidió', () => {
    expect(check()).toEqual([])
    expect(check({ ...journal, age: 17 })).toEqual([])
    expect(check({ ...journal, profileId: 'otro' })).toEqual([])
    expect(check(journal).map(r => [r.date, r.time])).toEqual([['2024-01-07', '09:00'], ['2024-01-07', '09:15']])
  })
  it('omite cada registro ya completado y conserva los pendientes', () => {
    const record = { date: '2024-01-02', adult: true, weight: { value: 75, unit: 'kg' } }
    expect(check({ ...journal, records: [record] }).map(r => r.kind)).toEqual(['measures'])
    expect(check({ ...journal, records: [{ ...record, measures: { arms: 32 } }] })).toEqual([])
    expect(check({ ...journal, records: [{ ...record, adult: false }] })).toHaveLength(2)
  })
  it('omite el mensual el segundo domingo', () => {
    const notices = planReminders({ ...setup({}, new Date(2024, 0, 8, 12)), journal })
    expect(notices.some(item => item.kind === 'measures')).toBe(false)
  })
})

describe('Recordatorio mensual de fotos', () => {
  const input = { ...setup(), now: { date: '2024-01-05', time: '08:00' } }
  const photos = { profileId: profile.id, age: 22, dates: [] }
  function photoReminders(changes: Partial<ReminderInput> = {}) {
    return planReminders({ ...input, photos, ...changes }).filter(item => item.kind === 'photo')
  }

  it('usa la lista verificada del titular adulto aunque esté vacía', () => {
    expect(photoReminders({ photos: undefined })).toEqual([])
    expect(photoReminders({ photos: { ...photos, profileId: 'otro' } })).toEqual([])
    for (const age of [17, 18.5, 111, NaN]) {
      expect(photoReminders({ photos: { ...photos, age } })).toEqual([])
    }
    for (const age of [18, 110]) {
      expect(photoReminders({ photos: { ...photos, age } })).toEqual([
        expect.objectContaining({ profileId: profile.id, date: '2024-01-07', time: '09:30' }),
      ])
    }
  })

  it('elige el primer domingo de la semana activa, incluso al cambiar de año', () => {
    const december = setup({}, new Date(2026, 11, 28, 12))
    expect(photoReminders({ ...december, now: { date: '2026-12-31', time: '12:00' } })).toEqual([
      expect.objectContaining({ date: '2027-01-03', time: '09:30' }),
    ])
    const secondWeek = setup({}, new Date(2024, 0, 8, 12))
    expect(photoReminders({ snapshot: secondWeek.snapshot })).toEqual([])
    expect(photoReminders({ snapshot: { profile } })).toEqual([])
    expect(photoReminders({ enabled: false })).toEqual([])
  })

  it('considera cualquier foto del mes del aviso con fecha de hoy o anterior', () => {
    const otherDates = ['2023-12-31', '2024-01-14']
    const withSaturday = { ...photos, dates: [...otherDates, '2024-01-06'] }
    expect(photoReminders({ photos: withSaturday })).toHaveLength(1)
    expect(photoReminders({ photos: { ...photos, dates: ['2024-01-05'] } })).toEqual([])

    const now = { date: '2024-01-07', time: '09:30' }
    expect(photoReminders({ now, photos: { ...photos, dates: otherDates } })).toHaveLength(1)
    expect(photoReminders({ now, photos: withSaturday })).toEqual([])
    expect(photoReminders({ now, photos: { ...photos, dates: ['2024-01-07'] } })).toEqual([])
    expect(photoReminders({ now: { ...now, time: '09:31' } })).toEqual([])
  })

  it('omite solo el aviso de fotos si la lista contiene una fecha dañada', () => {
    const baseline = planReminders(input)
    for (const date of ['2024-02-30', '2024-1-07', '2024-01-07T08:00:00Z', '']) {
      expect(planReminders({ ...input, photos: { ...photos, dates: ['2024-01-14', date] } })).toEqual(baseline)
    }
    expect(planReminders({ ...input, photos: { ...photos, dates: Array<string>(1) } })).toEqual(baseline)
  })

  it('mantiene una clave mensual estable y cancela el aviso si el titular registra la foto', () => {
    const now = { date: '2024-01-07', time: '09:00' }
    const scheduled = { ...input, now, photos, nextWeekReady: true }
    const previous = planReminders(scheduled)
    const photo = previous.find(item => item.kind === 'photo')!
    const afterPhoto = { ...scheduled, photos: { ...photos, dates: [now.date] } }
    const expected = { cancel: [photo.key], schedule: [], next: previous.filter(item => item !== photo) }
    expect(reconcileReminders(afterPhoto, previous)).toEqual(expected)
    expect(reconcileReminders({ ...scheduled, photos: undefined }, previous)).toEqual(expected)
    expect(reconcileReminders({ ...scheduled, deliveredKeys: [photo.key] }, previous)).toEqual(expected)
    expect(photoReminders({ now, photos: { ...photos, dates: ['2024-01-14'] } })[0]?.key).toBe(photo.key)
  })
})
