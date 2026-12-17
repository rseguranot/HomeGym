// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Action, Answers, Snapshot } from '../../src/contracts'
import { recommendMinutes, saveAnswers, validateAnswers } from '../../src/domain/questionnaire'
import Questionnaire from '../../src/ui/questionnaire/Questionnaire'
import { isComplete, optional, route, steps } from '../../src/ui/questionnaire/questions'

afterEach(cleanup)

const example: Answers = {
  age: 25, gender: 'Femenino', goal: 'Ganar fuerza', level: 'Principiante',
  days: [1, 3, 5], time: '06:30', minutes: 30, location: 'Casa',
  equipment: ['Sin equipo'], limitations: ['Sin saltos'], diet: 'Vegetariana',
  allergies: ['Ninguna'], motivation: 'Dame ánimo',
}

// Estos índices vienen de los borradores guardados. El orden visible es distinto.
const stored = [
  'age', 'gender', 'goal', 'level', 'days', 'time', 'minutes', 'location',
  'equipment', 'limitations', 'diet', 'allergies', 'motivation',
  'focusAreas', 'abilities', 'nextGoal', 'weightKg', 'heightCm',
  'homeObjects', 'dislikedFoods', 'extraMotivation',
] as const satisfies readonly (keyof Answers)[]
const adultPath = [0, 1, 2, 13, 14, 15, 3, 16, 17, 4, 5, 6, 7, 8, 18, 9, 10, 11, 19, 12, 20]

function mount(field: typeof stored[number], changes: Partial<Answers> = {}) {
  let snapshot: Snapshot = {
    profile: { id: 'demo', name: 'Ana', email: 'demo@example.test' },
    answers: { ...example, ...changes }, revision: 0, step: stored.indexOf(field),
  }
  const exit = vi.fn()
  const generate = vi.fn()
  async function apply(action: Action) {
    if (action.type === 'save') {
      const answers = saveAnswers(snapshot.answers, action.answers, action.step)
      snapshot = { ...snapshot, answers, step: action.step, revision: snapshot.revision + 1 }
    } else if (action.type === 'generate') {
      validateAnswers(action.answers)
      generate(action.answers)
    }
  }
  const form = () => createElement(Questionnaire, { snapshot, onAction: apply, onExit: exit, busy: false })
  const view = render(form())
  async function press(name = 'Continuar') {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
    view.rerender(form())
  }
  return { press, exit, generate, answers: () => snapshot.answers, step: () => snapshot.step }
}

function choose(label: string) {
  const option = screen.getByLabelText(label)
  expect(option).toBeVisible()
  fireEvent.click(option)
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

describe('Preguntas opcionales y recuperación de borradores', () => {
  it('conserva los índices de los borradores y acepta las 13 respuestas previas sin exigir opcionales', () => {
    expect(steps).toEqual(stored)
    expect(steps.filter(optional)).toEqual(stored.slice(13))
    expect(isComplete(example)).toBe(true)
    expect(route(18)).toEqual(adultPath.map(index => stored[index]))
    expect(route(17)).toEqual(adultPath.filter(index => index !== 16 && index !== 17).map(index => stored[index]))
  })

  it('navega por las 21 preguntas y permite generar el plan sin contestar las opcionales', async () => {
    const { press, step, generate } = mount('age')
    for (const [position, index] of adultPath.entries()) {
      expect(step()).toBe(index)
      const progress = screen.getByRole('progressbar')
      expect(progress).toHaveAttribute('max', '21')
      expect(progress).toHaveAttribute('value', String(position + 1))
      if (index === 20) break
      if (index < 13) expect(screen.queryByRole('button', { name: 'Responder después' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Ver mi plan' })).not.toBeInTheDocument()
      await press(index >= 13 ? 'Responder después' : 'Continuar')
    }
    expect(generate).not.toHaveBeenCalled()
    await press('Ver mi plan')
    expect(generate).toHaveBeenCalledExactlyOnceWith(example)
  })

  it('separa las zonas, las capacidades y la siguiente meta sin cambiar la principal', async () => {
    const { press, answers, step } = mount('goal')
    await press()
    expect(screen.queryByLabelText('Cargar objetos')).not.toBeInTheDocument()
    choose('Abdomen')
    choose('Espalda')
    await press()
    expect(screen.queryByLabelText('Espalda')).not.toBeInTheDocument()
    choose('Cargar objetos')
    choose('Mejorar movilidad')
    await press()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Mantener el progreso' }))
    await press('Atrás')
    expect(answers()).toMatchObject({
      goal: 'Ganar fuerza', focusAreas: ['Abdomen', 'Espalda'],
      abilities: ['Cargar objetos', 'Mejorar movilidad'], nextGoal: 'Mantener el progreso',
    })
    expect(screen.getByLabelText('Cargar objetos')).toBeChecked()
    await press('Atrás')
    expect(step()).toBe(13)
    expect(screen.getByLabelText('Espalda')).toBeChecked()
    choose('Abdomen')
    choose('Espalda')
    await press('Atrás')
    expect(answers().focusAreas).toEqual([])
    expect(screen.getByRole('radio', { name: 'Ganar fuerza' })).toBeChecked()
  })

  it('convierte libras a kg y recupera las dos medidas en sus respectivas pantallas', async () => {
    const { press, answers } = mount('level')
    await press()
    expect(screen.queryByLabelText('Estatura (cm)')).not.toBeInTheDocument()
    change('Peso (lb)', '150')
    await press('Kilogramos (kg)')
    expect(screen.getByLabelText('Peso (kg)')).toHaveValue(68.04)
    await press()
    expect(answers().weightKg).toBeCloseTo(150 * 0.45359237, 7)
    expect(screen.queryByLabelText('Peso (kg)')).not.toBeInTheDocument()
    change('Estatura (cm)', '165.5')
    await press()
    expect(answers().heightCm).toBe(165.5)
    await press('Atrás')
    expect(screen.getByLabelText('Estatura (cm)')).toHaveValue(165.5)
    await press('Atrás')
    expect(screen.getByRole('button', { name: 'Kilogramos (kg)' })).toHaveAttribute('aria-pressed', 'true')
    await press('Libras (lb)')
    expect(screen.getByLabelText('Peso (lb)')).toHaveValue(150)
  })

  it('permite borrar las medidas del borrador al confirmar los campos vacíos', async () => {
    const { press, answers, step } = mount('weightKg', { weightKg: 73, heightCm: 174 })
    change('Peso (lb)', '')
    await press()
    expect(answers().weightKg).toBeUndefined()
    expect(answers().heightCm).toBe(174)
    change('Estatura (cm)', '')
    await press()
    expect(step()).toBe(4)
    expect(answers().heightCm).toBeUndefined()
  })

  it('detiene el avance y enfoca la medida que se debe corregir', async () => {
    const { press, answers } = mount('weightKg')
    await press('Kilogramos (kg)')
    change('Peso (kg)', '-1')
    await press()
    expect(screen.getByLabelText('Peso (kg)')).toHaveFocus()
    expect(screen.getByLabelText('Peso (kg)')).toHaveAccessibleDescription(/peso/)
    change('Peso (kg)', '70')
    await press()
    change('Estatura (cm)', '300')
    await press()
    expect(screen.getByLabelText('Estatura (cm)')).toHaveFocus()
    expect(screen.getByLabelText('Estatura (cm)')).toHaveAttribute('aria-invalid', 'true')
    change('Estatura (cm)', '171')
    await press()
    expect(answers()).toMatchObject({ weightKg: 70, heightCm: 171 })
  })

  it('al corregir la edad retira las medidas y la meta de definición para menores', async () => {
    const { press, answers, step } = mount('age', { weightKg: 70, heightCm: 160, nextGoal: 'Definición muscular' })
    change('Edad ficticia en años', '17')
    await press()
    expect(screen.getByRole('progressbar')).toHaveAttribute('max', '19')
    expect(answers().weightKg).toBeUndefined()
    expect(answers().heightCm).toBeUndefined()
    expect(answers().nextGoal).toBeUndefined()
    await press()
    await press()
    await press('Responder después')
    await press('Responder después')
    expect(step()).toBe(15)
    expect(screen.queryByText('Definición muscular')).not.toBeInTheDocument()
    await press('Responder después')
    await press()
    expect(step()).toBe(4)
    expect(screen.getByLabelText('Lunes')).toBeInTheDocument()
    await press('Atrás')
    expect(step()).toBe(3)
    expect(screen.getByLabelText('Principiante')).toBeChecked()
  })

  it('propone la duración del dominio sin reemplazar una elección posterior', async () => {
    const { press, answers } = mount('minutes', { minutes: undefined })
    const suggestion = recommendMinutes(answers())
    expect(screen.getByLabelText(`${suggestion} min`)).toBeChecked()
    await press('Atrás')
    expect(answers().minutes).toBeUndefined()
    await press()
    await press()
    expect(answers().minutes).toBe(suggestion)
    await press('Atrás')
    choose('60 min')
    await press()
    await press('Atrás')
    expect(screen.getByLabelText('60 min')).toBeChecked()
  })

  it('mantiene los objetos de la casa al elegir Sin equipo', async () => {
    const { press, answers } = mount('equipment', { equipment: ['Bandas'] })
    choose('Sin equipo')
    await press()
    choose('Botellas de agua')
    choose('Silla estable')
    await press()
    expect(answers()).toMatchObject({ equipment: ['Sin equipo'], homeObjects: ['Botellas de agua', 'Silla estable'] })
  })

  it('preselecciona Variada y separa alergias de los nombres de ingredientes del menú', async () => {
    const { press, answers } = mount('diet', { diet: undefined })
    expect(screen.getByLabelText('Variada')).toBeChecked()
    await press()
    expect(answers().diet).toBe('Variada')
    choose('Huevo')
    await press()
    await press('Víveres')
    choose('Evitar guineíto verde')
    await press('Legumbres')
    choose('Evitar guandules')
    await press('Atrás')
    expect(answers()).toMatchObject({ allergies: ['Huevo'], dislikedFoods: ['guineíto verde', 'guandules'] })
    expect(screen.getByLabelText('Huevo')).toBeChecked()
    await press('Atrás')
    choose('Vegana')
    await press()
    expect(answers().diet).toBe('Vegana')
    await press()
    await press('Legumbres')
    expect(screen.getByLabelText('Evitar guandules')).toBeChecked()
  })

  it('reanuda el paso 13 antes del nivel pendiente y guarda al salir sin cambiar de pregunta', async () => {
    const { press, exit, answers, step } = mount('focusAreas', { level: undefined })
    choose('Piernas')
    await press('Salir')
    expect(exit).toHaveBeenCalledOnce()
    expect(step()).toBe(13)
    expect(answers().level).toBeUndefined()
    expect(answers().focusAreas).toEqual(['Piernas'])
    expect(screen.getByLabelText('Piernas')).toBeChecked()
  })

  it.each([
    ['focusAreas', 'Espalda', 14],
    ['abilities', 'Mejorar movilidad', 15],
    ['nextGoal', 'Mejorar resistencia', 3],
    ['homeObjects', 'Mochila', 9],
    ['dislikedFoods', 'Evitar lechosa', 12],
  ] as const)('Responder después conserva la respuesta guardada para %s', async (field, option, next) => {
    const saved = {
      focusAreas: ['Abdomen'], abilities: ['Cargar objetos'], nextGoal: 'Mantener el progreso',
      homeObjects: ['Toalla'], dislikedFoods: ['lechosa'],
    }
    const { press, answers, step } = mount(field, structuredClone(saved))
    if (field === 'dislikedFoods') await press('Frutas')
    choose(option)
    await press('Responder después')
    expect(step()).toBe(next)
    expect(answers()[field]).toEqual(saved[field])
  })

  it('al aplazar las medidas conserva las cifras guardadas y descarta la edición actual', async () => {
    const { press, answers, step } = mount('weightKg', { weightKg: 73, heightCm: 174 })
    await press('Kilogramos (kg)')
    change('Peso (kg)', '80')
    await press('Responder después')
    expect(step()).toBe(17)
    change('Estatura (cm)', '178')
    await press('Responder después')
    expect(step()).toBe(4)
    expect(answers()).toMatchObject({ weightKg: 73, heightCm: 174 })
  })

  it('mantiene una motivación principal y elimina duplicados al cambiarla', async () => {
    const { press, generate } = mount('motivation', { motivation: undefined })
    choose('Dame ánimo')
    await press()
    choose('Que me retes')
    choose('Que me expliques por qué')
    await press('Atrás')
    choose('Rétame')
    expect(screen.getByRole('radio', { name: 'Rétame' })).toBeChecked()
    await press()
    expect(screen.queryByLabelText('Que me retes')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Que me expliques por qué')).toBeChecked()
    await press('Ver mi plan')
    expect(generate).toHaveBeenCalledWith({
      ...example, motivation: 'Rétame', extraMotivation: ['Explícame por qué'],
    })
  })

  it('permite aplazar la última pregunta y genera una sola vez con la motivación adicional guardada', async () => {
    const { press, generate } = mount('extraMotivation', { extraMotivation: ['Rétame'] })
    choose('Que me retes')
    await press('Responder después')
    expect(generate).toHaveBeenCalledExactlyOnceWith({ ...example, extraMotivation: ['Rétame'] })
  })
})
