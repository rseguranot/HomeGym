import { describe, expect, it } from 'vitest'
import type { Plan } from '../../src/contracts'
import { calculateMedals, medalCase, plannedSessions, type Medal, type ProgressData } from '../../src/progress'
import { a, account, b, c, left, other, session, today, weight } from './fixtures'

const monday = '2026-12-14'
const sunday = '2026-12-20'

describe('Reconocimientos al cierre', () => {
  it('extrae únicamente sesiones del plan aceptado, con la fecha reprogramada y sin el menú', () => {
    const plan: Plan = {
      profileId: 'a', monday, revision: 2, reason: 'privado',
      days: [
        { date: monday, meals: [] },
        { date: today, meals: [], workout: { id: 'w1', title: 'privado', time: '10:00', minutes: 20, exercises: [] } },
      ],
    }
    const view = account()
    view.snapshot!.draft = plan
    expect(plannedSessions(view)).toEqual([])
    view.snapshot!.active = plan
    expect(plannedSessions(view)).toEqual([{ ...a, date: today, workoutId: 'w1' }])
    view.snapshot!.active = { ...plan, profileId: 'b' }
    expect(() => plannedSessions(view)).toThrow('perfil activo')
  })

  it('premia sesiones, días previstos distintos, aumento de sesiones y metas explícitas, jamás peso', () => {
    const sessions = [
      session(a, monday, 'a1'), session(a, monday, 'a2'), session(a, sunday, 'a3'),
      session(b, monday, 'b1'), session(b, today, 'b2'),
      session(c, monday, 'c1'), session(c, today, 'c2'), session(c, sunday, 'c3'),
      session(a, '2026-12-07', 'previa'), session(c, '2026-12-12', 'previa'), session(c, '2026-12-13', 'previa2'),
      session(b, monday, 'b1'), { ...session(b, today, 'b3'), complete: false },
      session(other, today, 'extra'), session(left, today, 'ajena'), session(b, '2026-12-21', 'futura'),
    ]
    const data: ProgressData = {
      sessions,
      scheduled: [sessions[0], sessions[1], { ...sessions[2], date: today }, sessions[3], sessions[4]],
      goals: [
        { ...a, monday, sessions: 4, minutes: 30 }, { ...b, monday, sessions: 2, minutes: 20 },
        { ...c, monday: '2026-12-07', sessions: 1, minutes: 1 }, { ...other, monday, sessions: 1 },
      ],
      entries: [weight(c, monday, 100), weight(c, sunday, 50)],
    }
    const copy = structuredClone(data)
    const results = calculateMedals(account(), data, sunday)
    expect(results).toEqual([
      { ...a, date: sunday, category: 'activity' }, { ...c, date: sunday, category: 'activity' },
      { ...b, date: sunday, category: 'consistency' }, { ...a, date: sunday, category: 'improvement' },
      { ...b, date: sunday, category: 'goals' },
    ])
    expect(calculateMedals(account(c), { ...data, entries: [] } as ProgressData, sunday)).toEqual(results)
    expect(calculateMedals(account(), data, today)).toEqual([])
    expect(data).toEqual(copy)
  })

  it('recalcula el domingo sin dar por hecho una semana anterior en cero ni duplicar reenvíos', () => {
    const sessions = [session(a, monday, 'a'), session(c, monday, 'c')]
    expect(calculateMedals(account(), { sessions }, sunday)).toHaveLength(2)
    const extra = session(c, sunday, 'extra')
    expect(calculateMedals(account(), { sessions: [...sessions, extra, extra] }, sunday))
      .toEqual([{ ...c, date: sunday, category: 'activity' }])
  })

  it('compara el porcentaje de sesiones previstas en el mes calendario y excluye extras y planes vacíos', () => {
    const date = '2026-12-31'
    const first = session(a, '2026-12-01', 'a1')
    const second = session(a, '2026-12-12', 'a2')
    const third = session(a, date, 'a3')
    const only = session(b, date, 'b1')
    const data = {
      scheduled: [
        first, second, third, only, only, session(b, '2026-11-30', 'prev'),
        session(b, '2027-01-01', 'next'), session({ ...b, familyId: 'otra' }, date, 'extra'),
      ],
      sessions: [
        first, first, second, { ...third, complete: false }, { ...third, date: '2026-11-30' },
        { ...third, date: '2027-01-01' }, { ...third, ...other }, session(a, today, 'extra'),
        session(c, today, 'c1'), session(c, sunday, 'c2'), session(c, date, 'c3'), only,
      ],
    }
    const winner = { ...b, date, category: 'personOfMonth' }
    expect(calculateMedals(account(), data, date)).toEqual([winner])
    expect(calculateMedals(account(), { ...data, sessions: [...data.sessions, third] }, date))
      .toEqual([{ ...winner, ...a }, winner])
    expect(calculateMedals(account(), { scheduled: [third] }, date)).toEqual([])
    expect(calculateMedals(account(), { sessions: [only] }, date)).toEqual([])
  })

  it('comparte porcentajes equivalentes, incluso en febrero bisiesto', () => {
    const date = '2024-02-29'
    const scheduled = [
      session(a, '2024-02-01', 'a1'), session(a, date, 'a2'),
      session(b, '2024-02-02', 'b1'), session(b, '2024-02-05', 'b2'),
      session(b, '2024-02-07', 'b3'), session(b, date, 'b4'),
    ]
    const data = { scheduled, sessions: [scheduled[1], scheduled[3], scheduled[4]] }
    expect(calculateMedals(account(), data, '2024-02-28')).toEqual([])
    expect(calculateMedals(account(), data, date)).toEqual([
      { ...a, date, category: 'personOfMonth' }, { ...b, date, category: 'personOfMonth' },
    ])
  })

  it('procesa ambos cierres cuando el mes termina en domingo', () => {
    const date = '2026-05-31'
    const sessions = [session(c, date, 'última')]
    expect(calculateMedals(account(), { sessions, scheduled: sessions }, date).map(row => row.category))
      .toEqual(['activity', 'consistency', 'personOfMonth'])
  })

  it('la vitrina personal conserva cierres anteriores, sin datos ajenos, duplicados, futuros o inválidos', () => {
    const prior: Medal = { ...a, date: '2025-12-31', category: 'personOfMonth' }
    const current: Medal = { ...a, date: sunday, category: 'activity' }
    const medals: Medal[] = [
      current, { ...prior, ...other }, prior, current, { ...current, ...c }, { ...prior, date: monday },
      { ...current, date: '2026-12-27' }, { ...current, category: 'weight' as Medal['category'] },
    ]
    expect(medalCase(account(), { medals }, sunday)).toEqual([prior, current])
    expect(medalCase(account(c), { medals }, sunday)).toEqual([{ ...current, ...c }])
  })
})
