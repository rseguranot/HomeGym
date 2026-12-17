import { describe, expect, it } from 'vitest'
import {
  calculateMedals, familyBoard, medalCase, personalProgress, react, recordEntry,
  type ProgressData, type Support,
} from '../../src/progress'
import { a, account, ages, b, c, left, other, session, today, weight } from './fixtures'

const monday = '2026-12-14'
const sunday = '2026-12-13'
const missing = 'Sin registro'

describe('Tablón dentro de la familia de confianza', () => {
  it.each(['inactive', 'invitedOnly', 'needsFamily'] as const)('cierra el acceso en estado %s', status => {
    const view = { ...account(), status }
    expect(() => familyBoard(view, {}, today, ages)).toThrow('membresía')
    expect(() => personalProgress(view, {}, today)).toThrow('membresía')
    expect(() => medalCase(view, {}, today)).toThrow('membresía')
    expect(() => calculateMedals(view, {}, sunday)).toThrow('membresía')
    expect(() => react(view, {}, today, 'x', '👏')).toThrow('membresía')
    expect(() => recordEntry(view, today, weight(a, today, 10))).toThrow('membresía')
  })

  it('requiere una identidad presente en la familia, incluso para el propietario', () => {
    const view = account()
    view.role = 'owner'
    view.family!.members.shift()
    expect(() => familyBoard(view, {}, today, ages)).toThrow('membresía')
    expect(() => familyBoard({ ...account(), snapshot: undefined }, {}, today, ages)).toThrow('membresía')
    expect(() => familyBoard({ ...account(), family: undefined }, {}, today, ages)).toThrow('membresía')
    expect(() => familyBoard(account(), {}, '2026-02-31', ages)).toThrow('Fecha')
  })

  it('muestra actividad de distintos hogares, sin arrastrar el historial privado de ningún rol', () => {
    const privateSession = {
      ...session(c, today, 's3', 21.5), title: 'privado', goal: 'privado', feedback: 'privado',
      photoId: 'privada', weight: 777, measurements: { legs: 555 },
    }
    const data: ProgressData = {
      entries: [
        weight(c, monday, 777), weight(c, today, 888),
        { ...a, kind: 'measurement', part: 'legs', date: monday, cm: 555 },
        { ...b, kind: 'photo', date: monday, photoId: 'privada' },
      ],
      sessions: [
        session(a, monday, 's1'), session(a, today, 's2'), session(a, today, 's2'),
        session(b, today, 's1'), privateSession, session(other, today, 'extra', 999),
        session(left, today, 'extra', 999), session(c, sunday, 'anterior', 999),
        { ...session(b, today, 'incompleta', 999), complete: false },
        session(c, '2026-12-17', 'futura', 999),
      ],
      medals: [{ ...c, date: sunday, category: 'activity' }],
    }
    for (const viewer of [a, b, c]) {
      const board = familyBoard(account(viewer), data, today, ages)
      expect(board.monday).toBe(monday)
      expect(board.members.map(row => [row.name, row.count, row.minutes]))
        .toEqual([['Ada', 2, 20], ['Bea', 1, 10], ['Cris', 1, 21.5]])
      expect(board.leaders).toEqual({ sessions: ['a'], minutes: ['c'] })
      expect(board.members[2]).not.toHaveProperty('weight')
      expect(board.members[2].sessions[0].title).toBe('Entrenamiento')
      expect(board.members[0].sessions[0].title).toBe('Fuerza y postura')
      expect(board.members[2].medals).toHaveLength(1)
      expect(JSON.stringify(board)).not.toMatch(/privad|777|888|555|999|@|photo|answers|goal|feedback|measurements/)
      expect(board).toEqual(familyBoard(account(viewer), { ...data, entries: [] }, today, ages))
    }
  })

  it('separa edad y datos, descarta registros adolescentes aun en la semana del cumpleaños', () => {
    const data: ProgressData = { entries: [
      weight(c, '2025-04-01', 777), weight(c, monday, 888), weight(c, '2026-12-15', 102),
      weight(c, today, 100),
    ] }
    const confirmed = { ...c, age: 18, adultSince: '2026-12-15' }
    const board = familyBoard(account(), data, today, [confirmed])
    expect(board.members[2].weight).toEqual({
      unit: 'lb', initial: { date: '2026-12-15', value: 102 }, current: { date: today, value: 100 },
      thisWeek: missing, sinceStart: { from: '2026-12-15', to: today, delta: -2, direction: 'Bajó' },
    })
    expect(board).toEqual(familyBoard(account(), { entries: data.entries!.slice(2) }, today, [confirmed]))
    // El perfil del propio lector aún figura con 17. La evidencia contradictoria no autoriza.
    expect(familyBoard(account(c), data, today, [confirmed]).members[2]).not.toHaveProperty('weight')
    for (const evidence of [[], ages, [confirmed, confirmed], [{ ...confirmed, familyId: 'otra' }],
      [{ ...confirmed, age: NaN }], [{ ...confirmed, age: 17 }]]) {
      expect(familyBoard(account(), data, today, evidence).members[2]).not.toHaveProperty('weight')
    }
    for (const adultSince of [undefined, '2026-06-31', '2026-12-17', '2025-12-16']) {
      const row = familyBoard(account(), data, today, [{ ...confirmed, adultSince }]).members[2]
      expect(row.weight).toEqual({ unit: 'lb', initial: missing, current: missing, thisWeek: missing, sinceStart: missing })
    }
  })

  it('normaliza en libras antes de comparar y conserva únicamente los dos extremos y variaciones fechadas', () => {
    const entries = [
      weight(a, monday, 45.359237, 'kg'), weight(a, today, 105),
      weight(a, '2026-10-01', 105), weight(a, '2026-11-01', 122), weight(a, today, NaN),
      weight(other, today, 333), weight(a, '2026-12-20', 999), weight(a, '2026-02-29', 90),
    ]
    const row = familyBoard(account(c), { entries }, today, ages).members[0]
    expect(row.weight).toEqual({
      unit: 'lb', initial: { date: '2026-10-01', value: 105 }, current: { date: today, value: 105 },
      thisWeek: { from: monday, to: today, delta: 5, direction: 'Subió' },
      sinceStart: { from: '2026-10-01', to: today, delta: 0, direction: 'Se mantuvo' },
    })
  })

  it('no sustituye un lunes ausente ni usa una sola medición para inferir estabilidad', () => {
    const entries = [weight(a, sunday, 80), weight(a, today, 79), weight(b, monday, 101)]
    const rows = familyBoard(account(), { entries }, today, ages).members
    expect(rows[0].weight?.thisWeek).toBe(missing)
    expect(rows[0].weight?.sinceStart).toMatchObject({ direction: 'Bajó', delta: -1 })
    expect(rows[1].weight).toMatchObject({ thisWeek: missing, sinceStart: missing })
  })

  it('nunca usa la duración prevista si faltan minutos reales', () => {
    const sessions = [session(a, monday, '1'), { ...session(a, today, '2'), activeMs: undefined }]
    const board = familyBoard(account(), { sessions }, today, ages)
    expect(board.members[0]).toMatchObject({ count: 2, minutes: null })
    expect(board.leaders.minutes).toEqual([])
  })
})

describe('Interacciones familiares', () => {
  const data: ProgressData = {
    sessions: [session(c, monday, 'w1')],
    medals: [{ ...c, category: 'activity', date: sunday }],
  }
  const target = familyBoard(account(b), data, today, ages).members[2]
  const medalId = target.medals[0].targetId
  const sessionId = target.sessions[0].targetId

  it('reacciona y deja ánimo en logros visibles con el remitente autenticado, sin duplicados', () => {
    const clap = react(account(b), data, today, medalId, '👏')
    const message = react(account(a), data, today, sessionId, '¡Vamos, tú puedes!')
    const forged = { ...clap, weight: 777, note: 'privado' }
    const reactions = [
      clap, message, forged, { ...message, ...left }, { ...clap, ...other },
      { ...message, date: sunday }, { ...message, date: '2027-02-01' },
      { ...clap, support: 'privado' as Support }, { ...message, targetId: 'foto' },
    ]
    expect(clap).toEqual({ ...b, targetId: medalId, date: today, support: '👏' })
    const source = { ...data, reactions }
    expect(familyBoard(account(c), source, today, ages).reactions).toEqual([clap, message])
    expect(familyBoard(account(other), source, today, ages).reactions).toEqual([])
    expect(familyBoard(account(), source, '2026-12-21', ages).reactions).toEqual([])
    expect(familyBoard(account(), { reactions }, today, ages).reactions).toEqual([])
  })

  it('oculta las reacciones si sale su autor o el titular del logro', () => {
    const reactions = [react(account(a), data, today, sessionId, '💪')]
    for (const id of ['a', 'c']) {
      const viewer = account(b)
      viewer.family!.members = viewer.family!.members.filter(row => row.id !== id)
      expect(familyBoard(viewer, { ...data, reactions }, today, ages).reactions).toEqual([])
    }
  })

  it('impide reaccionar a un destino privado, retirado, ajeno o con texto arbitrario', () => {
    expect(() => react(account(), data, today, 'peso', '👏')).toThrow()
    expect(() => react(account(), {}, today, medalId, '👏')).toThrow()
    expect(() => react(account(other), data, today, medalId, '👏')).toThrow()
    expect(() => react(account(), data, today, sessionId, 'privado' as Support)).toThrow()
  })
})
