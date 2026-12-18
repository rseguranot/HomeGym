import { describe, expect, it } from 'vitest'
import { parseCoachCommand } from '../../server/coach-command'
import { Denied } from '../../server/port'
import type { CoachCommand } from '../../src/contracts/coach'

const ask = { type: 'ask', id: 'Abc_12-3', text: '¿Qué toca hoy?' } as const
const remember = {
  type: 'remember',
  revision: 0,
  scope: 'today',
  text: 'Prefiero entrenar temprano.',
} as const
const edit = { type: 'edit', revision: 1, id: 1, text: 'Prefiero las tardes.' } as const
const forget = { type: 'forget', revision: 2, id: 1 } as const
const budget = {
  type: 'setBudget', period: '2026-12', global: 2500, family: 0, expectedGlobal: 2000, expectedFamily: 1000,
} as const
const familyId = '00000000-0000-4000-8000-000000000001'
const valid: CoachCommand[] = [
  { type: 'status' },
  { type: 'budgetStatus' },
  budget,
  ask,
  remember,
  { ...remember, scope: 'profile' },
  edit,
  forget,
]

function denied(body: string) {
  try {
    parseCoachCommand(body)
  } catch (error) {
    expect(error).toBeInstanceOf(Denied)
    expect(error).toMatchObject({ status: 400 })
    expect((error as Error).message).not.toContain('dato-ficticio')
    return
  }
  throw new Error('Se aceptó una solicitud inválida del coach.')
}

function reject(value: unknown) {
  denied(JSON.stringify(value))
}

describe('parseCoachCommand', () => {
  it('admite las operaciones de laboratorio y ambos alcances de memoria', () => {
    for (const command of valid) {
      expect(parseCoachCommand(JSON.stringify(command, null, 2))).toEqual(command)
    }
  })

  it('solo admite un UUID de familia en las operaciones administrativas', () => {
    for (const command of [budget, { type: 'budgetStatus' } as const]) {
      expect(parseCoachCommand(JSON.stringify({ ...command, familyId }))).toEqual({ ...command, familyId })
      for (const invalid of [null, 'otra', '00000000-0000-4000-8000-00000000000A', ' ' + familyId]) {
        reject({ ...command, familyId: invalid })
      }
    }
    reject({ ...ask, familyId })
    reject({ type: 'status', familyId })
  })

  it('solo recibe límites enteros en consultas completas y el período que se revisó', () => {
    for (const field of ['global', 'family', 'expectedGlobal', 'expectedFamily']) {
      for (const amount of [null, '100', false, -100, 0.1, 99, 101, 1e16])
        reject({ ...budget, [field]: amount })
    }
    for (const period of ['2026-00', '2026-13', '2026-2', '12/2026', 202612])
      reject({ ...budget, period })
    for (const field of ['spent', 'held', 'delivered', 'scope', 'now', 'threshold'])
      reject({ ...budget, [field]: 100 })
    denied(JSON.stringify(budget).replace('"global":2500', '"global":2500,"global":100'))
  })

  it('rechaza JSON incompleto, valores sin objeto y operaciones desconocidas', () => {
    for (const body of [
      '',
      ' ',
      '{',
      'null',
      '[]',
      'true',
      '1',
      '"status"',
      '{}',
      '{"type":"status",}',
      '{"type":"status"}{}',
      '{"type":"Status"}',
      '{"type":"admin"}',
    ]) {
      denied(body)
    }
  })

  it('rechaza claves repetidas, incluso con escapes, y respeta los dos puntos dentro del texto', () => {
    denied('{"type":"ask","type":"status"}')
    denied('{"type":"status","\\u0074ype":"status"}')
    denied('{"type":"ask","id":"incorrecto","id":"abcd1234","text":"hola"}')
    denied('{"type":"ask","id":"abcd1234","text":{"role":"owner"},"text":"hola"}')
    denied('{"type":"status","__proto__":{"role":"owner"}}')
    const command = { ...ask, text: 'Ejemplo: "id": "a:b" y una barra \\.' }
    expect(parseCoachCommand(JSON.stringify(command))).toEqual(command)
  })

  it('no permite aportar identidades, permisos, costos ni campos de otra operación', () => {
    for (const command of valid) {
      for (const key of [
        'profileId',
        'familyId',
        'sub',
        'identity',
        'role',
        'ownerSub',
        'cost',
        'budget',
        'available',
        'memory',
        'reply',
        'repeated',
        'timeZone',
        'instructions',
      ])
        reject({ ...command, [key]: 'dato-ficticio' })
    }
    reject({ type: 'status', text: 'hola' })
    reject({ ...ask, revision: 0 })
    reject({ ...remember, id: 1 })
    reject({ ...edit, scope: 'profile' })
    reject({ ...forget, text: 'hola' })
  })

  it('exige cada campo obligatorio y restringe el alcance de los recuerdos', () => {
    for (const command of valid) {
      for (const key of Object.keys(command)) reject({ ...command, [key]: undefined })
    }
    for (const scope of ['family', 'permanent', 'TODAY', ' today ', null, 1]) {
      reject({ ...remember, scope })
    }
  })

  it('valida los límites y el alfabeto del identificador de consulta sin corregirlo', () => {
    const longest = { ...ask, id: 'X'.repeat(96) }
    expect(parseCoachCommand(JSON.stringify(longest))).toEqual(longest)
    for (const id of [
      '',
      'abc1234',
      'x'.repeat(97),
      'abc:1234',
      'abc.1234',
      'abcd/123',
      'abcdeñ12',
      ' abcd1234',
      'abcd1234\n',
      12345678,
      null,
      ['abcd1234'],
    ])
      reject({ ...ask, id })
  })

  it.each([ask, remember, edit])(
    'limpia espacios y cuenta puntos de código en $type',
    (command) => {
      const spaced = { ...command, text: ' \t Quiero   entrenar\n  hoy.  ' }
      expect(parseCoachCommand(JSON.stringify(spaced))).toEqual({
        ...command,
        text: 'Quiero entrenar hoy.',
      })
      const limit = '🏠'.repeat(320)
      expect(parseCoachCommand(JSON.stringify({ ...command, text: limit }))).toEqual({
        ...command,
        text: limit,
      })
      for (const text of [
        '',
        '  \n\t ',
        '\u00a0',
        limit + 'a',
        'á'.repeat(321),
        'a\u0000b',
        'a\u200bb',
        'a\u202eb',
        '\ud800',
        '\udc00',
        null,
        1,
        false,
        ['texto'],
        { text: 'dato-ficticio' },
      ])
        reject({ ...command, text })
    },
  )

  it('acepta revisiones desde cero e identificadores de memoria positivos, todos enteros seguros', () => {
    const max = Number.MAX_SAFE_INTEGER
    for (const command of [remember, edit, forget]) {
      for (const revision of [0, max]) {
        const validRevision = { ...command, revision }
        expect(parseCoachCommand(JSON.stringify(validRevision))).toEqual(validRevision)
      }
      for (const revision of [null, false, '1', -1, 0.5, max + 1]) reject({ ...command, revision })
    }
    for (const command of [edit, forget]) {
      const largest = { ...command, id: max }
      expect(parseCoachCommand(JSON.stringify(largest))).toEqual(largest)
      for (const id of [null, false, '1', -1, 0, 1.5, max + 1]) reject({ ...command, id })
    }
    denied('{"type":"forget","revision":1e999,"id":1}')
    denied('{"type":"forget","revision":0,"id":1e999}')
  })
})
