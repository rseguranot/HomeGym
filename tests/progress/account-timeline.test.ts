import { describe, expect, it } from 'vitest'
import type { Plan, Workout } from '../../src/contracts'
import type { StoredWorkout } from '../../src/contracts/workout'
import type { DemoSnapshot } from '../../src/data/planner'
import { withBreaks } from '../../src/domain/breaks'
import { shift } from '../../src/progress/core'
import { accountTimeline, demoTimeline, type TimelineJournal } from '../../src/progress/timeline'

const profile = { id: 'titular', name: 'Prueba privada', email: 'prueba@example.test' }
const base: DemoSnapshot = { profile, answers: { age: 20 }, revision: 5, step: 1 }
function week(monday: string, id: string, index: number): Plan {
  const workout: Workout = {
    id, title: 'Título privado', time: '08:00', minutes: 10, exercises: ['Media sentadilla'],
  }
  return {
    profileId: profile.id, revision: 1, monday, reason: 'Motivo privado',
    days: Array.from({ length: 7 }, (_, i) => ({
      date: shift(monday, i), meals: [], workout: i === index ? workout : undefined,
    })),
  }
}

// Una recuperación conserva el ID original. El miércoles programado quedó en descanso después del cierre.
const originalId = 'titular-2026-12-28-w'
const archived = withBreaks(week('2026-12-28', originalId, 2), [{ from: '2026-12-30', through: '2026-12-30' }])
const active = week('2027-01-04', 'actual', 0)
const snapshot = { ...base, history: [archived], active }
const journal: TimelineJournal = {
  profileId: profile.id, revision: 2,
  records: [
    { date: '2026-12-31', weight: { value: 175, unit: 'lb' }, measures: { arms: 33 }, adult: false },
    { date: '2027-01-01', weight: { value: 160, unit: 'lb' }, measures: { waist: 82 }, adult: true },
  ],
}
const stored: StoredWorkout = {
  profileId: profile.id, workoutId: originalId, scheduledDate: '2026-12-30',
  revision: 3, minutes: 10, location: 'Casa', equipment: ['Mancuernas'],
  startedAtMs: Date.parse('2027-01-04T03:45:00Z'), endedAtMs: Date.parse('2027-01-04T03:59:59.999Z'),
  activeMs: 605_999, blockIndex: 4, complete: true,
  sets: [{ coached: 10, corrected: 0 }, { coached: 10, corrected: 7 }], coachedReps: 20, recordedReps: 7,
  feedback: { difficulty: 'Muy difícil', feeling: 'Comentario privado' },
}
const otherDay: StoredWorkout = {
  ...stored, workoutId: 'actual', scheduledDate: active.monday, endedAtMs: Date.parse('2027-01-04T04:00:00Z'),
  activeMs: 9000, blockIndex: 1, complete: false, sets: [{ coached: 3, corrected: 1 }],
  coachedReps: 3, recordedReps: 1,
}

describe('Línea de tiempo privada de la cuenta', () => {
  it('integra bitácora, planes y cierres en ambos lados de la medianoche de Santo Domingo, sin divulgar comentarios', () => {
    const workouts = Object.freeze([otherDay, stored, stored])
    const before = structuredClone({ snapshot, journal, workouts })
    const rows = accountTimeline(snapshot, journal, workouts, 'kg')
    expect(rows).toStrictEqual([
      { id: 'plan:2027-01-04', date: '2027-01-04', kind: 'plan', title: 'Plan actual', detail: '1 sesión prevista' },
      { id: 'session:2027-01-04', date: '2027-01-04', kind: 'session',
        title: 'Cierre anticipado', detail: '9 s · 1 repetición' },
      { id: 'session:2026-12-30', date: '2027-01-03', kind: 'session',
        title: 'Sesión completada', detail: '10 min 5 s · 7 repeticiones', workoutRef: '2026-12-28' },
      { id: 'journal:2027-01-01', date: '2027-01-01', kind: 'journal',
        title: 'Peso y medidas', detail: 'Peso 72.57 kg · Cintura 82 cm' },
      { id: 'plan:2026-12-28', date: '2026-12-28', kind: 'plan',
        title: 'Plan aceptado', detail: '0 sesiones previstas' },
    ])
    expect(JSON.stringify(rows)).not.toContain(originalId)
    expect({ snapshot, journal, workouts }).toEqual(before)
  })

  it('usa el día aceptado de la rutina pausada y filtra perfiles, fechas o identificadores ajenos antes de deduplicar', () => {
    const wrong = [
      { ...stored, profileId: 'otro' }, { ...stored, scheduledDate: archived.monday },
      { ...stored, scheduledDate: active.monday }, { ...stored, workoutId: 'otro' },
      { ...otherDay, workoutId: originalId },
    ].map(item => ({ ...item, revision: 100, activeMs: 888 }))
    const foreign = { ...archived, profileId: 'otro', revision: 10 }
    const state = { ...snapshot, history: [archived, foreign, archived] }
    const journalOfOther = { ...journal, profileId: 'otro' }
    expect(accountTimeline(state, journalOfOther, wrong, 'lb')).toEqual(demoTimeline(snapshot))
    const rows = accountTimeline(state, journalOfOther, [...wrong, stored], 'lb')
    expect(rows.filter(row => row.kind === 'session')).toMatchObject([{ detail: '10 min 5 s · 7 repeticiones' }])
    expect(rows.some(row => row.kind === 'journal')).toBe(false)
    expect(accountTimeline({ ...state, profile: { ...profile, id: ' ' } }, journal, [stored], 'lb')).toEqual([])
  })

  it('descarta borradores, versiones reemplazadas, semanas de otro perfil y días fuera de su semana', () => {
    const replaced = { ...week(archived.monday, 'reemplazo', 2), revision: 2 }
    const wrongWeek = { ...archived, monday: '2026-12-21' }
    const state = { ...base, draft: active, history: [replaced, archived, wrongWeek], active: { ...active, profileId: 'otro' } }
    expect(accountTimeline(state, journal, [otherDay, stored], 'lb')).toEqual(demoTimeline(state, journal))
    const wrongDate = { ...base, active: wrongWeek }
    expect(accountTimeline(wrongDate, journal, [stored], 'lb')).toEqual(demoTimeline(wrongDate, journal))
  })

  it('prefiere la revisión mayor y el último cierre, distingue cero corregido de un ejercicio por tiempo', () => {
    const zero = {
      ...stored, revision: 4, recordedReps: 0, sets: stored.sets.map(set => ({ ...set, corrected: 0 })),
      endedAtMs: otherDay.endedAtMs,
    }
    const older = { ...zero, endedAtMs: stored.endedAtMs, activeMs: 600_000 }
    const hold = { ...otherDay, recordedReps: 0, coachedReps: 0, sets: [], activeMs: 60_000 }
    const workouts = [older, stored, zero, hold, zero]
    const rows = accountTimeline(snapshot, journal, workouts, 'lb')
    expect(rows.filter(row => row.kind === 'session')).toMatchObject([
      { date: '2027-01-04', detail: '10 min 5 s · 0 repeticiones' },
      { date: '2027-01-04', detail: '1 min' },
    ])
    expect(accountTimeline(snapshot, journal, [...workouts].reverse(), 'lb')).toEqual(rows)
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length)
  })

  it.each([15, 16, 17, undefined, NaN])('con edad %s conserva los entrenamientos sin mostrar datos corporales', age => {
    const rows = accountTimeline({ ...snapshot, answers: { age } }, journal, [stored], 'lb')
    expect(rows.map(row => row.kind)).toEqual(['plan', 'session', 'plan'])
    expect(JSON.stringify(rows)).not.toMatch(/peso|cintura|brazos|175|160|privad|difícil|titular|@/i)
  })

  it('sin entrenamientos conserva solo los datos propios de la etapa adulta con la unidad elegida', () => {
    const rows = accountTimeline({ ...base, answers: { age: 18 } }, journal, [], 'lb')
    expect(rows).toMatchObject([{ date: '2027-01-01', detail: 'Peso 160 lb · Cintura 82 cm' }])
  })

  it('rechaza cierres con tiempos, revisiones o conteos inválidos sin perder otros eventos', () => {
    const invalid = [
      { ...stored, startedAtMs: NaN }, { ...stored, endedAtMs: 0 },
      { ...stored, endedAtMs: Number.MAX_SAFE_INTEGER }, { ...stored, activeMs: -1 },
      { ...stored, activeMs: stored.endedAtMs - stored.startedAtMs + 1 },
      { ...stored, revision: 0 }, { ...stored, recordedReps: Infinity }, { ...stored, recordedReps: -3 },
    ]
    expect(accountTimeline(snapshot, journal, invalid, 'kg')).toEqual(demoTimeline(snapshot, journal, [], 'kg'))
  })
})
