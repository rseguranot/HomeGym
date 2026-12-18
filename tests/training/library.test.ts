// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Answers } from '../../src/contracts'
import { planSession, trainingStore } from '../../src/training'
import { guides, libraryExercises, libraryLevels } from '../../src/training/library'
import { ExerciseLibrary } from '../../src/ui/ExerciseLibrary'

const names = (answers: Partial<Answers>, query = '') =>
  libraryExercises(answers, { query }).map(item => item.name)

describe('Catálogo de entrenamiento', () => {
  it('conserva las 24 guías de la sesión sin exigir un perfil ni crear referencias visuales', () => {
    const catalog = libraryExercises({})
    expect(catalog).toHaveLength(24)
    expect(catalog.filter(item => item.photo).map(item => item.name))
      .toEqual(['Media sentadilla', 'Movilidad de hombros'])
    for (const item of catalog) {
      expect(item.cue).toBe(guides[item.name].cue)
      expect(item.group.trim()).not.toBe('')
      const plan = planSession({
        id: 'prueba', title: 'Prueba', minutes: 2, time: '08:00',
        exercises: ['Media sentadilla', item.name],
      }, {
        gender: 'Femenino', goal: 'Ganar fuerza', equipment: [item.equipment],
        location: 'Gimnasio', limitations: ['Sin restricciones'],
      })
      const block = plan.blocks.find(block => 'exercise' in block && block.exercise === item.name)
      expect(block).toBeDefined()
      expect(block?.kind === 'hold').toBe(Boolean(item.timed))
    }
  })

  it('filtra por nombre y grupo muscular sin exigir tildes ni mayúsculas', () => {
    expect(names({}, '  biceps ')).toEqual(['Curl de bíceps de pie con mancuernas'])
    expect(names({}, 'CUADRICEPS')).toEqual(['Media sentadilla', 'Prensa de piernas en máquina'])
    expect(names({}, 'monton')).toEqual([])
  })

  it('el nivel de consulta puede reducir el del perfil sin superarlo', () => {
    const beginner = { level: 'Principiante' }
    expect(libraryLevels(beginner)).toEqual(['Principiante'])
    expect(libraryExercises(beginner, { level: 'Avanzado' })).toEqual(libraryExercises(beginner))
    expect(names(beginner, 'plancha')).toEqual(['Plancha de rodillas'])
    expect(names(beginner)).not.toContain('Saltos laterales')
    expect(names({ level: 'Intermedio' })).toContain('Bicicleta abdominal')
    expect(names({ level: 'Intermedio' })).not.toContain('Escalador de montaña')
    expect(libraryExercises({ level: 'Avanzado' }, { level: 'Principiante' })).toEqual(libraryExercises(beginner))
  })

  it('aplica ambas restricciones al escalador y respeta las exclusiones del perfil', () => {
    const profile = { limitations: ['Sin saltos'] }
    expect(names(profile)).not.toContain('Escalador de montaña')
    expect(names(profile)).not.toContain('Saltos laterales')
    expect(names(profile)).toContain('Plancha frontal')
    const standing = libraryExercises({ limitations: ['Sin ejercicios de piso'] })
    expect(standing.map(item => item.name)).not.toContain('Escalador de montaña')
    expect(standing).toHaveLength(16)
    const results = libraryExercises(profile, { limitations: ['Sin ejercicios de piso'] })
    expect(results).toHaveLength(15)
    expect(results.some(item => item.floor || item.jumps)).toBe(false)
    expect(profile.limitations).toEqual(['Sin saltos'])
  })

  it('omite las máquinas en casa y no usa los objetos del hogar como equipo', () => {
    const profile = { equipment: ['Bandas', 'Máquinas'] }
    expect(names({ ...profile, location: 'Casa' }, 'remo')).toEqual(['Remo con banda elástica'])
    expect(names({ ...profile, location: 'Gimnasio' }, 'remo')).toEqual(['Remo con banda elástica', 'Remo en máquina'])
    expect(names({ equipment: ['Sin equipo'], homeObjects: ['Botellas de agua'] }, 'remo')).toEqual([])
  })

  it('describe la variante de silla solo si el perfil la declaró y entrena en casa', () => {
    const home = { location: 'Casa', equipment: ['Sin equipo'], limitations: ['Sin ejercicios de piso', 'Sin saltos'] }
    const withChair = { ...home, homeObjects: ['Silla estable'] }
    expect(libraryExercises(withChair, { query: 'silla' })).toEqual([
      expect.objectContaining({ name: 'Sentarse y levantarse de una silla', equipment: 'Silla estable',
        cue: expect.stringContaining('sin ruedas') }),
    ])
    expect(names(home, 'silla')).toEqual([])
    expect(names({ ...withChair, location: 'Gimnasio' }, 'silla')).toEqual([])
  })
})

const dialog = HTMLDialogElement.prototype
const needsDialog = !dialog.showModal
beforeAll(() => {
  if (needsDialog) {
    dialog.showModal = function () { this.open = true }
    dialog.close = function () { this.open = false }
  }
})
afterAll(() => {
  if (needsDialog) {
    Reflect.deleteProperty(dialog, 'showModal')
    Reflect.deleteProperty(dialog, 'close')
  }
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Consulta desde Entrenamiento', () => {
  const title = 'Biblioteca de ejercicios'
  function open() {
    fireEvent.click(screen.getByRole('button', { name: title }))
    return within(screen.getByRole('dialog', { name: title }))
  }

  it('abre la técnica, músculos y equipo sin iniciar sesión y descarta la consulta al cerrar', () => {
    const start = vi.spyOn(trainingStore, 'start')
    render(createElement(ExerciseLibrary, { answers: {} }))
    const catalog = open()
    fireEvent.change(catalog.getByRole('searchbox'), { target: { value: 'abdominal corto' } })
    expect(catalog.getByRole('status')).toHaveTextContent('1 ejercicio')
    fireEvent.click(catalog.getByText('Abdominal corto'))
    expect(catalog.getByText(/Eleva un poco los hombros/)).toBeVisible()
    expect(catalog.getByText(/Abdomen/)).toBeVisible()
    expect(catalog.getByText(/Sin equipo/)).toBeVisible()
    expect(catalog.queryByRole('img')).not.toBeInTheDocument()
    fireEvent.click(catalog.getByRole('button', { name: 'Cerrar' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(open().getByRole('searchbox')).toHaveValue('')
    expect(start).not.toHaveBeenCalled()
  })

  it('permite bajar el nivel y añadir restricciones sin quitar las del perfil', () => {
    const answers = { level: 'Intermedio', limitations: ['Sin saltos'] }
    render(createElement(ExerciseLibrary, { answers }))
    const catalog = open()
    const jumps = catalog.getByRole('checkbox', { name: 'Sin saltos' })
    expect(jumps).toBeChecked()
    expect(jumps).toBeDisabled()
    expect(catalog.queryByRole('option', { name: 'Avanzado' })).not.toBeInTheDocument()
    fireEvent.change(catalog.getByRole('searchbox'), { target: { value: 'plancha' } })
    expect(catalog.getByText('Plancha frontal')).toBeVisible()
    fireEvent.change(catalog.getByRole('combobox'), { target: { value: 'Principiante' } })
    expect(catalog.queryByText('Plancha frontal')).not.toBeInTheDocument()
    fireEvent.click(catalog.getByText('Plancha de rodillas'))
    expect(catalog.getByText(/Por tiempo/)).toBeVisible()
    fireEvent.click(catalog.getByRole('checkbox', { name: 'Sin ejercicios de piso' }))
    expect(catalog.getByRole('status')).toHaveTextContent('No encontramos ejercicios')
    expect(answers).toEqual({ level: 'Intermedio', limitations: ['Sin saltos'] })
  })
})
