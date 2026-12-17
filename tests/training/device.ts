import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, vi } from 'vitest'
import { planSession } from '../../src/training'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

export const plan = planSession({
  id: 'sesion-1', title: 'Sesión de prueba', time: '08:00', minutes: 2,
  exercises: ['Media sentadilla', 'Elevación de talones'],
}, {
  gender: 'Femenino', goal: 'Ganar fuerza', location: 'Casa',
  equipment: ['Sin equipo'], limitations: ['Sin restricciones'],
})
