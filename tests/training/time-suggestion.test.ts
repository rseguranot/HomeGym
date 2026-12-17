import { describe, expect, it } from 'vitest'
import type { Workout } from '../../src/contracts'
import { planSession, startSession, type Session } from '../../src/training'
import { shorterToday } from '../../src/training/time-suggestion'

const now = Date.UTC(2026, 5, 30, 12)
const day = 86_400_000
const workout: Workout = {
  id: 'hoy', title: 'Rutina de prueba', minutes: 20, time: '08:00', exercises: ['Media sentadilla'],
}
const plan = planSession(workout, {
  gender: 'Femenino', location: 'Casa', goal: 'Ganar fuerza',
  equipment: ['Sin equipo'], limitations: ['Sin restricciones'],
})

function closed(workoutId: string, endedAtMs: number, shortOnTime?: boolean): Session {
  return {
    ...startSession('p1', { ...plan, workoutId }, endedAtMs - 30_000),
    revision: 4, atMs: endedAtMs, activeMs: 30_000,
    mode: {
      type: 'finished', endedAtMs,
      feedback: { feeling: 'Faltó tiempo', difficulty: 'Muy difícil', shortOnTime },
    },
  }
}
const first = closed('ayer', now - day, true)
const second = closed('anterior', now - 2 * day, true)
const suggest = (...sessions: Session[]) => shorterToday('p1', workout, sessions, now)

describe('Sugerencia de menos minutos solo para hoy', () => {
  it.each([
    [5, undefined], [9, undefined], [10, 5], [11, 5], [15, 7], [20, 10], [29, 14], [30, 15], [60, 15],
  ] as const)('para una rutina de %i minutos propone %s con dos respuestas afirmativas', (minutes, expected) => {
    expect(shorterToday('p1', { ...workout, minutes }, [second, first], now)).toBe(expected)
  })

  it('usa los tres últimos cierres por fecha, aunque lleguen desordenados, y no modifica las entradas', () => {
    const latest = closed('reciente', now, false)
    const previous = closed('antigua', now - 3 * day, false)
    const sessions = Object.freeze([second, latest, previous, first])
    const before = structuredClone({ sessions, workout })
    expect(shorterToday('p1', workout, sessions, now)).toBe(10)
    expect({ sessions, workout }).toEqual(before)
    expect(suggest(second, first, closed('tercera', now, true))).toBe(10)
  })

  it('no deduce motivos por duración, texto libre, dificultad o falta de registros', () => {
    expect(suggest()).toBeUndefined()
    expect(suggest(first)).toBeUndefined()
    expect(suggest(first, closed('sin-respuesta', now))).toBeUndefined()
    expect(suggest(second, first, closed('no', now - 1, false), closed('sin-respuesta', now))).toBeUndefined()
  })

  it('incluye exactamente los últimos 21 días y descarta cierres futuros o con fechas inválidas', () => {
    const limit = now - 21 * day
    expect(suggest(closed('ahora', now, true), closed('límite', limit, true))).toBe(10)
    expect(suggest(first, closed('antigua', limit - 1, true), closed('futura', now + 1, true))).toBeUndefined()
    expect(suggest(first, { ...second, startedAtMs: now + 1 })).toBeUndefined()
    expect(shorterToday('p1', workout, [first, second], NaN)).toBeUndefined()
  })

  it('excluye la rutina actual, otros perfiles y sesiones sin cerrar antes de elegir los tres cierres', () => {
    const other = { ...closed('otra', now, true), profileId: 'p10' }
    const current = closed(workout.id, now, true)
    const closing: Session = { ...closed('cierre', now, true), mode: { type: 'closing', endedAtMs: now } }
    const paused: Session = { ...closed('pausa', now), mode: { type: 'paused', reason: 'discomfort' } }
    expect(suggest(first, current, other, closing, paused)).toBeUndefined()
    expect(suggest(first, second, current, other, closing, paused)).toBe(10)
  })

  it('cuenta una sola vez cada rutina del perfil y respeta su revisión más reciente', () => {
    expect(suggest(first, structuredClone(first))).toBeUndefined()
    const replaced = { ...closed('ayer', now - day, false), revision: first.revision + 1 }
    expect(suggest(first, second, replaced)).toBeUndefined()
    expect(suggest(replaced, second, first)).toBeUndefined()
    const negative = closed('no', now, false)
    expect(suggest(second, negative, first, structuredClone(negative))).toBe(10)
  })
})
