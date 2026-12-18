import { afterEach, describe, expect, it, vi } from 'vitest'
import { planReminders } from '../../src/reminders'
import { demoPhotoDates, markDemoPhotoAdded, photoDatesChanged } from '../../src/progress/reminder-photos'
import {
  loadPreferences,
  markDelivered,
  savePreferences,
  wasDelivered,
  type Preferences,
} from '../../src/reminders/preferences'

const defaults: Preferences = { workout: true, mealTimes: {} }
const allMeals: Preferences = {
  workout: false,
  mealTimes: {
    Desayuno: '00:00',
    'Merienda de la mañana': '09:05',
    Almuerzo: '12:30',
    'Merienda de la tarde': '16:00',
    Cena: '23:59',
  },
}

function storage() {
  const rows = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => { rows.set(key, value) },
  })
  return rows
}

afterEach(() => vi.unstubAllGlobals())

describe('Preferencias locales de los avisos', () => {
  it('conserva el silencio por titular y omite solo ese intervalo si el registro previo está dañado', () => {
    const rows = storage()
    const prefs = { ...allMeals, quietHours: { start: '22:00', end: '07:00' } }
    savePreferences('ana', prefs)
    expect(loadPreferences('ana')).toEqual(prefs)
    expect(loadPreferences('juan')).toEqual(defaults)
    expect(() => savePreferences('ana', { ...prefs, quietHours: { start: '07:00', end: '07:00' } })).toThrow(/silencio/)
    expect(loadPreferences('ana')).toEqual(prefs)
    const key = [...rows.keys()][0]
    rows.set(key, JSON.stringify({ ...prefs, quietHours: { start: '25:00', end: '01:00' } }))
    expect(loadPreferences('ana')).toEqual(allMeals)
    savePreferences('ana', allMeals)
    expect(loadPreferences('ana')).toEqual(allMeals)
  })

  it('inicia con entrenamientos activos y comidas desactivadas sin escribir ni compartir objetos', () => {
    const rows = storage()
    const initial = loadPreferences('ana')
    expect(initial).toEqual(defaults)
    initial.mealTimes.Cena = '20:00'
    expect(loadPreferences('ana')).toEqual(defaults)
    expect(loadPreferences('juan')).toEqual(defaults)
    expect(rows.size).toBe(0)
  })

  it('conserva los cinco turnos exactos por perfil y permite retirar uno o todos', () => {
    const rows = storage()
    const juan = { workout: true, mealTimes: { Cena: '19:00' } }
    savePreferences('ana', allMeals)
    savePreferences('juan', juan)
    const loaded = loadPreferences('ana')
    expect(loaded).toEqual(allMeals)
    delete loaded.mealTimes['Merienda de la mañana']
    expect(loadPreferences('ana')).toEqual(allMeals)
    savePreferences('ana', loaded)
    expect(loadPreferences('ana')).toEqual(loaded)
    savePreferences('ana', { workout: false, mealTimes: {} })
    expect(loadPreferences('ana')).toEqual({ workout: false, mealTimes: {} })
    expect(loadPreferences('juan')).toEqual(juan)
    expect(rows.size).toBe(2)
  })

  it('permite activar y retirar el aviso de fotos sin exponer fechas ni compartirlo entre perfiles', () => {
    const rows = storage()
    expect(loadPreferences('ana').photos).toBeUndefined()
    savePreferences('ana', { ...allMeals, photos: true })
    expect(loadPreferences('ana')).toEqual({ ...allMeals, photos: true })
    expect(loadPreferences('juan')).toEqual(defaults)
    expect([...rows.values()][0]).not.toContain('2026-12-03')
    savePreferences('ana', { ...allMeals, photos: false })
    expect(loadPreferences('ana')).toEqual(allMeals)
  })

  it('solo serializa el indicador y los horarios incluso si se recibe contenido adicional', () => {
    const rows = storage()
    const prefs = { ...allMeals, title: 'Título de prueba', body: 'Plato de prueba', toJSON: () => 'Otro texto' }
    savePreferences('ana', prefs)
    expect(JSON.parse([...rows.values()][0])).toEqual(allMeals)
    expect(JSON.stringify([...rows])).not.toMatch(/prueba|Otro texto/)
  })

  it.each(['{', 'null', 'true', '[]', '"texto"', '{"workout":"false","mealTimes":42}'])(
    'recupera los valores iniciales ante datos inválidos %s', raw => {
      const rows = storage()
      savePreferences('ana', allMeals)
      const [key] = rows.keys()
      rows.set(key, raw)
      expect(loadPreferences('ana')).toEqual(defaults)
      expect(rows.get(key)).toBe(raw)
    },
  )

  it('descarta solo los turnos dañados sin reactivar un aviso deshabilitado', () => {
    const rows = storage()
    savePreferences('ana', defaults)
    const [key] = rows.keys()
    rows.set(key, '{"workout":false,"mealTimes":{"Desayuno":"07:00","Cena":"24:00","Almuerzo":930,"Otro":"11:00","__proto__":"10:00"}}')
    expect(loadPreferences('ana')).toEqual({ workout: false, mealTimes: { Desayuno: '07:00' } })
    rows.set(key, '{"workout":false,"mealTimes":null}')
    expect(loadPreferences('ana')).toEqual({ workout: false, mealTimes: {} })
  })

  it.each(['7:30', '24:00', '12:60', '09:5', '08:00:00', ' 08:00', '08:00 ', '', 700, null])(
    'rechaza la hora %j sin reemplazar las preferencias vigentes', invalid => {
      storage()
      savePreferences('ana', allMeals)
      const prefs = { workout: true, mealTimes: { Cena: '19:30', Almuerzo: invalid } }
      expect(() => savePreferences('ana', prefs as Preferences)).toThrow()
      expect(loadPreferences('ana')).toEqual(allMeals)
    },
  )

  it.each(['Merienda', 'Merienda de la manana', 'desayuno', 'Almuerzo ', 'constructor', '__proto__'])(
    'rechaza el turno ajeno al menú «%s»', slot => {
      const rows = storage()
      expect(() => savePreferences('ana', { workout: false, mealTimes: { [slot]: '12:00' } })).toThrow()
      expect(rows.size).toBe(0)
    },
  )

  it('rechaza indicadores y mapas inválidos antes de escribir', () => {
    const rows = storage()
    const malformed: unknown[] = [
      null, {}, { workout: 1, mealTimes: {} }, { workout: true, mealTimes: [] },
      { workout: false, mealTimes: new Map([['Cena', '19:00']]) },
    ]
    for (const invalid of malformed) {
      expect(() => savePreferences('ana', invalid as Preferences)).toThrow()
    }
    expect(rows.size).toBe(0)
  })
})

it('conserva la fecha ficticia añadida solo para el perfil de la galería y avisa sin incluir datos', () => {
  const rows = storage()
  const events = new EventTarget()
  const notified = vi.fn()
  events.addEventListener(photoDatesChanged, notified)
  vi.stubGlobal('window', events)
  expect(demoPhotoDates('ana')).toEqual(['2026-12-03', '2026-12-17'])
  markDemoPhotoAdded('ana')
  expect(demoPhotoDates('ana')).toContain('2026-12-10')
  expect(demoPhotoDates('juan')).not.toContain('2026-12-10')
  expect([...rows.values()]).toEqual(['1'])
  expect(notified).toHaveBeenCalledOnce()
  expect(notified.mock.calls[0][0]).not.toHaveProperty('detail')
})

describe('Marcas de entrega', () => {
  it('usa la clave del programador sin guardar títulos, duplicar marcas ni mezclar fechas o perfiles', () => {
    const rows = storage()
    function reminder(id: string, date: string, title: string) {
      const profile = { id, name: 'Ejemplo', email: 'ejemplo@example.test' }
      const meals = [{ id: 'plato', slot: 'Merienda de la mañana', title, ingredients: [] }]
      const active = { profileId: id, revision: 1, monday: '2026-12-14', days: [{ date, meals }], reason: '' }
      return planReminders({
        snapshot: { profile, active }, enabled: true, now: { date, time: '00:00' }, mealTimes: allMeals.mealTimes,
      })[0]
    }
    const first = reminder('ana', '2026-12-14', 'Plato de prueba')
    expect(wasDelivered(first.key)).toBe(false)
    markDelivered(first.key)
    markDelivered(first.key)
    expect(rows.size).toBe(1)
    expect(JSON.stringify([...rows])).not.toMatch(/Plato|prueba/)
    expect(wasDelivered(reminder('ana', '2026-12-14', 'Otro plato').key)).toBe(true)
    expect(wasDelivered(reminder('juan', '2026-12-14', 'Plato de prueba').key)).toBe(false)
    expect(wasDelivered(reminder('ana', '2026-12-15', 'Plato de prueba').key)).toBe(false)
  })

  it('separa las marcas de las preferencias y descarta marcas corruptas', () => {
    const rows = storage()
    markDelivered('ana')
    const [key] = rows.keys()
    savePreferences('ana', allMeals)
    expect(wasDelivered('ana')).toBe(true)
    rows.set(key, 'false')
    expect(wasDelivered('ana')).toBe(false)
    expect(loadPreferences('ana')).toEqual(allMeals)
  })

  it('no crea claves compartidas cuando faltan identificadores', () => {
    const rows = storage()
    expect(loadPreferences(' ')).toEqual(defaults)
    expect(wasDelivered('')).toBe(false)
    expect(() => savePreferences('', defaults)).toThrow(/perfil/)
    expect(() => markDelivered('  ')).toThrow(/aviso/)
    expect(rows.size).toBe(0)
  })
})

describe('Almacenamiento no disponible', () => {
  it('tolera que el navegador bloquee el acceso a localStorage y comunica el fallo al guardar', () => {
    storage()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('Bloqueado', 'SecurityError') },
    })
    expect(loadPreferences('ana')).toEqual(defaults)
    expect(wasDelivered('ana:aviso')).toBe(false)
    expect(() => savePreferences('ana', defaults)).toThrow(/guardar/)
    expect(() => markDelivered('ana:aviso')).toThrow(/guardar/)
  })

  it('propaga la falta de espacio sin simular que se guardó una preferencia o una entrega', () => {
    storage()
    savePreferences('ana', allMeals)
    localStorage.setItem = () => { throw new DOMException('Sin espacio', 'QuotaExceededError') }
    expect(() => savePreferences('ana', defaults)).toThrow(/guardar/)
    expect(() => markDelivered('ana:aviso')).toThrow(/guardar/)
    expect(loadPreferences('ana')).toEqual(allMeals)
    expect(wasDelivered('ana:aviso')).toBe(false)
  })
})
