import { describe, expect, it } from 'vitest'
import { planReminders, type Reminder } from '../../src/reminders'
import { nativePlan } from '../../src/reminders/native-plan'

const profile = { id: 'perfil:ana', name: 'Ana', email: 'ana@example.test' }
const now = new Date(2026, 11, 28, 8).getTime()

function reminder(changes: Partial<Reminder> = {}): Reminder {
  return {
    profileId: profile.id, key: 'clave-privada', kind: 'meal',
    date: '2026-12-28', time: '09:00', title: 'Desayuno de Ana', body: 'Mangú con huevo',
    ...changes,
  }
}

describe('Plan de avisos nativos', () => {
  it('usa la hora ya calculada por el programador y entrega solo texto genérico de cada tipo', () => {
    const monday = '2026-12-28'
    const items = planReminders({
      snapshot: {
        profile,
        active: {
          profileId: profile.id, monday, revision: 1, reason: '',
          days: [{
            date: monday,
            workout: { id: 'rutina-privada', title: 'Fuerza de Ana', time: '00:05', minutes: 20, exercises: [] },
            meals: [{ id: 'plato', slot: 'Desayuno', title: 'Mangú con huevo', ingredients: [] }],
          }],
        },
      },
      enabled: true, now: { date: '2026-12-27', time: '23:49' },
      mealTimes: { Desayuno: '08:30' }, nextWeekReady: true,
      photos: { profileId: profile.id, age: 22, dates: [] },
    })
    const result = nativePlan(profile.id, items, new Date(2026, 11, 27, 23, 49, 59).getTime())
    const notification = (type: RegExp, at: Date) => ({
      id: expect.any(Number), title: expect.stringMatching(type), body: expect.stringMatching(/HomeGym/),
      schedule: { at },
    })
    expect(result).toStrictEqual([
      notification(/entrenamiento/i, new Date(2026, 11, 27, 23, 50)),
      notification(/comida/i, new Date(2026, 11, 28, 8, 30)),
      {
        id: expect.any(Number), title: 'HomeGym', body: 'Revisa tu progreso mensual.',
        schedule: { at: new Date(2027, 0, 3, 9, 30) },
      },
      notification(/semana/i, new Date(2027, 0, 3, 17)),
    ])
    const privateText = items.map(item => ({ ...item, title: profile.email, body: 'Mensaje privado de Ana' }))
    expect(nativePlan(profile.id, privateText, new Date(2026, 11, 27).getTime())).toEqual(result)
    expect(JSON.stringify(result)).not.toMatch(/\bAna\b|perfil|example\.test|privad|fuerza|desayuno|mangú|huevo|foto|medidas/i)
  })

  it('emite el mismo texto genérico para fotos y medidas sin compartir su identificador', () => {
    const photo = reminder({ kind: 'photo', key: 'foto-privada', body: 'Foto de Ana' })
    const measures = reminder({ kind: 'measures', key: 'medidas-privadas', body: 'Peso de Ana' })
    const result = nativePlan(profile.id, [photo, measures], now)
    expect(result.map(({ title, body }) => ({ title, body }))).toEqual([
      { title: 'HomeGym', body: 'Revisa tu progreso mensual.' },
      { title: 'HomeGym', body: 'Revisa tu progreso mensual.' },
    ])
    expect(new Set(result.map(item => item.id)).size).toBe(2)
  })

  it('aísla el perfil y descarta los avisos vencidos, incluso al inicio exacto del minuto', () => {
    const future = reminder({ time: '08:01' })
    const mixed = [
      reminder({ profileId: 'juan', time: '08:02' }),
      reminder({ key: 'vencido', time: '07:59' }),
      reminder({ key: 'actual', time: '08:00' }),
      future,
    ]
    const result = nativePlan(profile.id, mixed, now)
    expect(result).toEqual(nativePlan(profile.id, [future], now))
    expect(result.map(item => item.schedule.at)).toEqual([new Date(2026, 11, 28, 8, 1)])
    expect(nativePlan('juan', mixed, now).map(item => item.schedule.at)).toEqual([new Date(2026, 11, 28, 8, 2)])
    expect(nativePlan('otro', mixed, now)).toEqual([])
    expect(nativePlan(profile.id, [future], now + 61_000)).toEqual([])
  })

  it('deduplica por clave sin perder avisos simultáneos ni modificar la entrada', () => {
    const meal = Object.freeze(reminder())
    const workout = Object.freeze(reminder({ kind: 'workout', key: 'otra-clave' }))
    const items = Object.freeze([reminder({ time: '10:30' }), workout, meal, meal, reminder({ time: '07:30' })])
    const result = nativePlan(profile.id, items, now)
    expect(result).toHaveLength(2)
    expect(new Set(result.map(item => item.id)).size).toBe(2)
    expect(result.every(item => item.schedule.at.getTime() === new Date(2026, 11, 28, 9).getTime())).toBe(true)
    expect(nativePlan(profile.id, [...items].reverse(), now)).toEqual(result)
    expect(nativePlan(profile.id, [meal, workout], now)).toEqual(result)
  })

  it('mantiene el identificador al ajustar la hora bajo la misma clave y no comparte fechas mutables', () => {
    const first = nativePlan(profile.id, [reminder()], now)
    first[0].schedule.at.setTime(0)
    const later = nativePlan(profile.id, [reminder({ time: '23:59' })], now)
    expect(later[0].id).toBe(first[0].id)
    expect(later[0].schedule.at).toEqual(new Date(2026, 11, 28, 23, 59))
    expect(nativePlan(profile.id, [reminder()], now)[0].schedule.at).toEqual(new Date(2026, 11, 28, 9))
  })

  it('omite fechas imposibles, horas no canónicas y claves o tipos inválidos sin perder el día bisiesto', () => {
    const invalid = [
      ...['2027-02-29', '2027-04-31', '2027-13-01', '2027-3-01', '2027-03-01T00:00:00Z']
        .map(date => reminder({ date, key: date })),
      ...['24:00', '12:60', '9:00', '08:5', '09:00:00', '09:00Z', ' 09:00', '09:00 ']
        .map(time => reminder({ time, key: time })),
      reminder({ key: '  ' }), reminder({ kind: 'constructor' as Reminder['kind'] }),
    ]
    const valid = reminder({ key: 'bisiesto', date: '2028-02-29', time: '00:00' })
    const result = nativePlan(profile.id, [...invalid, valid], now)
    expect(result.map(item => item.schedule.at)).toEqual([new Date(2028, 1, 29)])
    expect(nativePlan(' ', [reminder({ profileId: ' ' })], now)).toEqual([])
    expect(nativePlan(profile.id, [valid], NaN)).toEqual([])
  })

  it('omite la hora que el reloj local salta y programa una sola vez la hora repetida', () => {
    const spring = reminder({ date: '2027-03-14', time: '02:30' })
    const fall = reminder({ date: '2027-11-07', time: '01:30', key: 'noviembre' })
    const local = new Date(2027, 2, 14, 2, 30)
    // En Santo Domingo las 02:30 existen. En Nueva York el reloj pasa de 01:59 a 03:00.
    const expected = local.getHours() === 2 ? [local] : []
    const result = nativePlan(profile.id, [fall, spring, fall], now)
    expect(result.map(item => item.schedule.at)).toEqual([...expected, new Date(2027, 10, 7, 1, 30)])
  })

  it('resuelve colisiones dentro de 41000 a 41999 y prioriza los 1000 avisos más cercanos', () => {
    const items = Array.from({ length: 1001 }, (_, index) => reminder({
      key: 'aviso-' + index,
      date: '2026-12-29',
      time: String(Math.floor(index / 60)).padStart(2, '0') + ':' + String(index % 60).padStart(2, '0'),
    }))
    const result = nativePlan(profile.id, items, now)
    expect(result.map(item => item.id).sort((a, b) => a - b)).toEqual(Array.from({ length: 1000 }, (_, i) => 41000 + i))
    expect(result[0].schedule.at).toEqual(new Date(2026, 11, 29))
    expect(result.at(-1)?.schedule.at).toEqual(new Date(2026, 11, 29, 16, 39))
    expect(nativePlan(profile.id, items.reverse(), now)).toEqual(result)
  })
})
