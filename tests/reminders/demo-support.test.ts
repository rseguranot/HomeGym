import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Support } from '../../src/progress'
import { loadSupport, saveSupport } from '../../src/reminders/demo-support'

const monday = '2026-12-14'
const nextMonday = '2026-12-21'
const choices: Support[] = ['👏', '💪', '❤️', '¡Buen trabajo!', '¡Vamos, tú puedes!']

function storage() {
  const rows = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => { rows.set(key, value) },
    removeItem: (key: string) => { rows.delete(key) },
  })
  return rows
}

afterEach(() => vi.unstubAllGlobals())

describe('Ánimo semanal en la demo de Familia', () => {
  it('reemplaza el ánimo anterior y permite quitarlo varias veces', () => {
    const rows = storage()
    expect(loadSupport('ana', monday, 'luis')).toBeUndefined()
    expect(rows.size).toBe(0)
    for (const choice of choices) {
      saveSupport('ana', monday, 'luis', choice)
      saveSupport('ana', monday, 'luis', choice)
      expect(loadSupport('ana', monday, 'luis')).toBe(choice)
      expect(rows.size).toBe(1)
    }
    saveSupport('ana', monday, 'luis', undefined)
    saveSupport('ana', monday, 'luis', undefined)
    expect(loadSupport('ana', monday, 'luis')).toBeUndefined()
    expect(rows.size).toBe(0)
  })

  it('aísla el perfil, la semana y el destinatario al reemplazar o quitar un ánimo', () => {
    const rows = storage()
    saveSupport('ana', monday, 'luis', '👏')
    saveSupport('ana', monday, 'carla', '❤️')
    saveSupport('juan', monday, 'luis', '💪')
    saveSupport('ana', nextMonday, 'luis', '¡Buen trabajo!')
    saveSupport('ana', monday, 'luis', '¡Vamos, tú puedes!')
    expect(loadSupport('ana', monday, 'luis')).toBe('¡Vamos, tú puedes!')
    saveSupport('ana', monday, 'luis', undefined)
    expect(loadSupport('ana', monday, 'luis')).toBeUndefined()
    expect(loadSupport('ana', monday, 'carla')).toBe('❤️')
    expect(loadSupport('juan', monday, 'luis')).toBe('💪')
    expect(loadSupport('ana', nextMonday, 'luis')).toBe('¡Buen trabajo!')
    expect(rows.size).toBe(3)
  })

  it.each(['', 'texto libre', '👏 ', 'constructor', '__proto__', '{"support":"👏"}', 'null'])(
    'ignora el valor dañado %j y permite reemplazarlo', raw => {
      const rows = storage()
      saveSupport('ana', monday, 'carla', '💪')
      const [key] = rows.keys()
      rows.set(key, raw)
      expect(loadSupport('ana', monday, 'carla')).toBeUndefined()
      expect(rows.get(key)).toBe(raw)
      saveSupport('ana', monday, 'carla', '👏')
      expect(loadSupport('ana', monday, 'carla')).toBe('👏')
    },
  )

  it('rechaza texto libre y tipos inesperados sin perder el ánimo anterior', () => {
    storage()
    saveSupport('ana', monday, 'luis', '💪')
    const invalid: unknown[] = [null, false, 1, 'otro', 'constructor', ['👏'], { support: '💪' }]
    for (const value of invalid) {
      expect(() => saveSupport('ana', monday, 'luis', value as Support)).toThrow(/ánimo/)
      expect(loadSupport('ana', monday, 'luis')).toBe('💪')
    }
  })

  it.each([
    ['', monday, 'luis'], ['  ', monday, 'luis'], ['ana', monday, 'Luis'], ['ana', monday, 'juan'],
    ['ana', '2026-12-15', 'carla'], ['ana', '2026-02-30', 'luis'], ['ana', '14/12/2026', 'luis'],
  ])('descarta un ámbito inválido (%s, %s, %s) antes de tocar el almacenamiento', (id, week, person) => {
    const rows = storage()
    const target = person as 'luis' | 'carla'
    const read = vi.spyOn(localStorage, 'getItem')
    expect(loadSupport(id, week, target)).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
    expect(() => saveSupport(id, week, target, '👏')).toThrow()
    expect(() => saveSupport(id, week, target, undefined)).toThrow()
    expect(rows.size).toBe(0)
  })

  it('tolera lecturas bloqueadas e informa los fallos al guardar y quitar', () => {
    storage()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('Acceso bloqueado', 'SecurityError') },
    })
    expect(loadSupport('juan', monday, 'carla')).toBeUndefined()
    expect(() => saveSupport('juan', monday, 'carla', '❤️')).toThrow(/guardar/)
    expect(() => saveSupport('juan', monday, 'carla', undefined)).toThrow(/quitar/)
  })

  it('conserva el ánimo si falla la escritura o el borrado', () => {
    storage()
    saveSupport('ana', monday, 'luis', '👏')
    localStorage.setItem = () => { throw new DOMException('Sin espacio', 'QuotaExceededError') }
    localStorage.removeItem = () => { throw new DOMException('Acceso bloqueado', 'SecurityError') }
    expect(() => saveSupport('ana', monday, 'luis', '💪')).toThrow(/guardar/)
    expect(loadSupport('ana', monday, 'luis')).toBe('👏')
    expect(() => saveSupport('ana', monday, 'luis', undefined)).toThrow(/quitar/)
    expect(loadSupport('ana', monday, 'luis')).toBe('👏')
  })
})
