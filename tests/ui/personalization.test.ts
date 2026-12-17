// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Action, Answers, Snapshot } from '../../src/contracts'
import { recommendMinutes, saveAnswers, validateAnswers } from '../../src/domain/questionnaire'
import Questionnaire from '../../src/ui/questionnaire/Questionnaire'
import { steps, type Field } from '../../src/ui/questionnaire/questions'

afterEach(cleanup)

const example: Answers = {
  age: 25, gender: 'Femenino', goal: 'Ganar fuerza', level: 'Principiante',
  days: [1, 3, 5], time: '06:30', minutes: 30, location: 'Casa',
  equipment: ['Sin equipo'], limitations: ['Sin saltos'], diet: 'Vegetariana',
  allergies: ['Ninguna'], motivation: 'Dame ánimo',
}

function mount(field: Field, changes: Partial<Answers> = {}) {
  let snapshot: Snapshot = {
    profile: { id: 'demo', name: 'Ana', email: 'demo@example.test' },
    answers: { ...example, ...changes }, revision: 0, step: steps.indexOf(field),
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
  return { press, exit, generate, answers: () => snapshot.answers }
}

function open(title: RegExp) {
  fireEvent.click(screen.getByText(title, { selector: 'summary' }))
}

function choose(label: string) {
  fireEvent.click(screen.getByLabelText(label))
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

describe('Personalización en los 13 pasos del cuestionario', () => {
  it('guarda los intereses al retroceder y permite quitarlos sin cambiar la meta principal', async () => {
    const { press, answers, exit } = mount('goal')
    open(/^Zonas/)
    choose('Abdomen')
    choose('Espalda')
    open(/^Capacidades/)
    choose('Cargar objetos')
    choose('Mejorar movilidad')
    open(/^Tu próxima meta/)
    change('Siguiente meta', 'Mantener el progreso')
    await press('Atrás')
    expect(answers()).toMatchObject({
      goal: 'Ganar fuerza', focusAreas: ['Abdomen', 'Espalda'],
      abilities: ['Cargar objetos', 'Mejorar movilidad'], nextGoal: 'Mantener el progreso',
    })
    await press()
    open(/^Zonas/)
    expect(screen.getByLabelText('Espalda')).toBeChecked()
    choose('Abdomen')
    choose('Espalda')
    open(/^Tu próxima meta/)
    change('Siguiente meta', '')
    await press('Salir')
    expect(exit).toHaveBeenCalledOnce()
    expect(answers().focusAreas).toEqual([])
    expect(answers().nextGoal).toBeUndefined()
  })

  it('convierte libras a kg, conserva la precisión al cambiar de unidad y permite borrar las medidas', async () => {
    const { press, answers } = mount('level')
    open(/^Peso y estatura/)
    change('Peso (lb)', '150')
    change('Estatura (cm)', '165.5')
    change('Unidad de peso', 'kg')
    expect(screen.getByLabelText('Peso (kg)')).toHaveValue(68.04)
    await press()
    expect(answers().weightKg).toBeCloseTo(150 * 0.45359237, 7)
    expect(answers().heightCm).toBe(165.5)
    await press('Atrás')
    open(/^Peso y estatura/)
    expect(screen.getByLabelText('Unidad de peso')).toHaveValue('kg')
    change('Unidad de peso', 'lb')
    expect(screen.getByLabelText('Peso (lb)')).toHaveValue(150)
    change('Peso (lb)', '')
    change('Estatura (cm)', '')
    await press('Atrás')
    expect(answers().weightKg).toBeUndefined()
    expect(answers().heightCm).toBeUndefined()
  })

  it('abre la sección con errores y enfoca la medida que se debe corregir', async () => {
    const { press, answers } = mount('level')
    open(/^Peso y estatura/)
    change('Unidad de peso', 'kg')
    change('Peso (kg)', '-1')
    change('Estatura (cm)', '300')
    open(/^Peso y estatura/)
    await press()
    expect(screen.getByLabelText('Peso (kg)')).toHaveFocus()
    expect(screen.getByLabelText('Peso (kg)')).toHaveAccessibleDescription(/peso/)
    change('Peso (kg)', '70')
    await press()
    expect(screen.getByLabelText('Estatura (cm)')).toHaveFocus()
    expect(screen.getByLabelText('Estatura (cm)')).toHaveAttribute('aria-invalid', 'true')
    change('Estatura (cm)', '171')
    await press()
    expect(answers()).toMatchObject({ weightKg: 70, heightCm: 171 })
  })

  it('al corregir la edad retira las medidas y la meta de definición para menores', async () => {
    const { press, answers } = mount('age', { weightKg: 70, heightCm: 160, nextGoal: 'Definición muscular' })
    change('Edad ficticia en años', '17')
    await press()
    expect(answers().weightKg).toBeUndefined()
    expect(answers().heightCm).toBeUndefined()
    expect(answers().nextGoal).toBeUndefined()
    await press()
    open(/^Tu próxima meta/)
    expect(screen.queryByText('Definición muscular')).not.toBeInTheDocument()
    await press()
    expect(screen.queryByText(/^Peso y estatura/)).not.toBeInTheDocument()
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
    open(/^Objetos/)
    choose('Botellas de agua')
    choose('Silla estable')
    choose('Sin equipo')
    await press()
    expect(answers()).toMatchObject({ equipment: ['Sin equipo'], homeObjects: ['Botellas de agua', 'Silla estable'] })
  })

  it('preselecciona Variada y separa alergias de los nombres de ingredientes del menú', async () => {
    const { press, answers } = mount('diet', { diet: undefined })
    expect(screen.getByLabelText('Variada')).toBeChecked()
    await press()
    expect(answers().diet).toBe('Variada')
    open(/^Alimentos/)
    open(/^Víveres/)
    choose('Evitar guineíto verde')
    open(/^Legumbres/)
    choose('Evitar guandules')
    choose('Huevo')
    await press('Atrás')
    expect(answers()).toMatchObject({ allergies: ['Huevo'], dislikedFoods: ['guineíto verde', 'guandules'] })
    choose('Vegana')
    await press()
    expect(answers().diet).toBe('Vegana')
    expect(screen.getByLabelText('Evitar guandules')).toBeChecked()
  })

  it('guarda una preferencia al salir aunque la pregunta del paso esté pendiente', async () => {
    const { press, exit, answers } = mount('goal', { goal: undefined })
    open(/^Zonas/)
    choose('Piernas')
    await press('Salir')
    expect(exit).toHaveBeenCalledOnce()
    expect(answers().goal).toBeUndefined()
    expect(answers().focusAreas).toEqual(['Piernas'])
  })

  it('mantiene una motivación principal y elimina duplicados al cambiarla', async () => {
    const { press, generate } = mount('motivation', { motivation: undefined })
    choose('Dame ánimo')
    open(/^Otras formas/)
    choose('Que me retes')
    choose('Que me expliques por qué')
    choose('Rétame')
    await press('Atrás')
    await press()
    expect(screen.getByRole('radio', { name: 'Rétame' })).toBeChecked()
    await press('Ver mi plan')
    expect(generate).toHaveBeenCalledWith({
      ...example, motivation: 'Rétame', extraMotivation: ['Explícame por qué'],
    })
  })
})
