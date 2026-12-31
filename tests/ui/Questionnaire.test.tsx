// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Action, Answers, Snapshot } from '../../src/contracts'
import Questionnaire from '../../src/ui/questionnaire/Questionnaire'

afterEach(cleanup)

const empty: Snapshot = {
  profile: { id: 'demo-1', name: 'Ana', email: 'ana@example.test' },
  answers: {}, revision: 0, step: 0,
}

const example: Answers = {
  age: 28, gender: 'Femenino', goal: 'Ganar fuerza', level: 'Principiante',
  days: [0, 2, 6], time: '07:05', minutes: 20, location: 'Casa',
  equipment: ['Sin equipo'], limitations: ['Sin saltos'], diet: 'Vegetariana',
  allergies: ['Ninguna'], motivation: 'Dame ánimo',
}

function mount(initial: Snapshot = empty) {
  const actions: Action[] = []
  const exit = vi.fn()
  let saved = initial
  function Demo() {
    const [snapshot, setSnapshot] = useState(initial)
    async function apply(action: Action) {
      actions.push(action)
      if (action.type === 'save') {
        saved = { ...snapshot, step: action.step, answers: action.answers, revision: snapshot.revision + 1 }
        setSnapshot(saved)
      }
    }
    return <Questionnaire snapshot={snapshot} onAction={apply} onExit={exit} busy={false} />
  }
  const { unmount } = render(<Demo />)
  return { actions, exit, snapshot: () => saved, unmount }
}

function choose(label: string) {
  fireEvent.click(screen.getByLabelText(label))
}

function setAge(age: string) {
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: age } })
}

async function press(name = 'Continuar') {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
}

describe('Cuestionario guiado de HomeGym', () => {
  it('guarda los 20 avances y solicita solo un borrador con las 13 respuestas completas', async () => {
    const { actions } = mount()
    expect(screen.getByRole('heading')).toHaveFocus()
    expect(screen.getByRole('progressbar')).toHaveAttribute('max', '21')
    expect(screen.queryByText(/Sofía|Leo/)).not.toBeInTheDocument()
    setAge('28')
    await press()
    expect(screen.getByRole('heading')).toHaveFocus()
    expect(screen.queryByText(/Sofía|Leo/)).not.toBeInTheDocument()
    choose('Femenino')
    await press()
    expect(screen.getByText('¡Hola! Soy Sofía, tu coach.')).toBeInTheDocument()
    expect(screen.getByLabelText('Bajar de peso')).toBeInTheDocument()
    choose('Ganar fuerza')
    await press()
    for (let i = 0; i < 3; i++) await press('Responder después')
    choose('Principiante')
    await press()
    await press('Responder después')
    await press('Responder después')
    await press()
    expect(screen.getByRole('alert')).toHaveTextContent('al menos una opción')
    expect(screen.getByLabelText('Lunes')).toHaveFocus()
    choose('Domingo')
    choose('Lunes')
    choose('Miércoles')
    await press()
    await press()
    expect(screen.getByRole('alert')).toHaveTextContent('AM o PM')
    expect(screen.getByLabelText('Hora de entrenamiento · hora')).toHaveFocus()
    fireEvent.change(screen.getByLabelText('Hora de entrenamiento · minutos'), { target: { value: '05' } })
    fireEvent.change(screen.getByLabelText('Hora de entrenamiento · hora'), { target: { value: '7' } })
    await press()
    expect(screen.getAllByRole('radio').map(input => input.getAttribute('value')))
      .toEqual(['10', '15', '20', '30', '45', '60'])
    choose('20 min')
    await press()
    choose('Casa')
    await press()
    expect(screen.queryByLabelText('Máquinas')).not.toBeInTheDocument()
    choose('Sin equipo')
    await press()
    await press('Responder después')
    choose('Sin restricciones')
    choose('Sin saltos')
    expect(screen.getByLabelText('Sin restricciones')).not.toBeChecked()
    await press()
    choose('Vegetariana')
    await press()
    choose('Huevo')
    choose('Leche')
    expect(screen.getByLabelText('Huevo')).toBeChecked()
    choose('Ninguna')
    expect(screen.getByLabelText('Huevo')).not.toBeChecked()
    expect(screen.getByLabelText('Leche')).not.toBeChecked()
    await press()
    await press('Responder después')
    expect(screen.getByRole('heading')).toHaveTextContent('Cuando te cuesta seguir')
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '20')
    await press()
    expect(actions).toHaveLength(19)
    choose('Dame ánimo')
    await press()
    await press('Ver mi plan')
    expect(actions.map(action => action.type === 'save' ? action.step : action.type))
      .toEqual([1, 2, 13, 14, 15, 3, 16, 17, 4, 5, 6, 7, 8, 18, 9, 10, 11, 19, 12, 20, 'generate'])
    expect(actions.at(-1)).toEqual({ type: 'generate', answers: example })
  })

  it('rechaza edades inválidas, admite ambos límites y retira la meta de peso al bajar de 18', async () => {
    const { actions, snapshot } = mount()
    setAge('18')
    for (const age of ['', '14', '17.5', '111']) {
      setAge(age)
      await press()
      expect(screen.getByRole('spinbutton')).toHaveFocus()
      expect(screen.getByRole('spinbutton')).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByRole('alert')).toHaveTextContent('15')
    }
    expect(actions).toHaveLength(0)
    setAge('110')
    await press()
    choose('Masculino')
    await press()
    expect(screen.getByText('¡Hola! Soy Leo, tu coach.')).toBeInTheDocument()
    choose('Bajar de peso')
    await press('Atrás')
    expect(snapshot().answers.goal).toBe('Bajar de peso')
    await press('Atrás')
    setAge('15')
    await press()
    expect(snapshot().answers.goal).toBeUndefined()
    expect(screen.getByLabelText('Masculino')).toBeChecked()
    await press()
    expect(screen.queryByLabelText('Bajar de peso')).not.toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
  })

  it('guarda antes de salir y recupera la misma pregunta y selección', async () => {
    const before = mount({ ...empty, step: 4, answers: example })
    choose('Martes')
    await press('Salir')
    expect(before.exit).toHaveBeenCalledOnce()
    expect(before.snapshot().step).toBe(4)
    before.unmount()
    const after = mount(before.snapshot())
    expect(screen.getByLabelText('Lunes')).toBeChecked()
    expect(screen.getByLabelText('Martes')).toBeChecked()
    expect(screen.getByLabelText('Domingo')).toBeChecked()
    await press('Atrás')
    expect(after.snapshot().step).toBe(17)
    await press('Atrás')
    await press('Atrás')
    expect(after.snapshot().step).toBe(3)
    expect(screen.getByLabelText('Principiante')).toBeChecked()
  })

  it('excluye máquinas al elegir Sin equipo o cambiar de gimnasio a casa', async () => {
    const { snapshot } = mount({
      ...empty, step: 8, answers: { ...example, location: 'Gimnasio', equipment: ['Máquinas'] },
    })
    choose('Sin equipo')
    expect(screen.queryByLabelText('Máquinas')).not.toBeInTheDocument()
    choose('Bandas')
    expect(screen.getByLabelText('Sin equipo')).not.toBeChecked()
    choose('Máquinas')
    await press('Atrás')
    expect(snapshot().answers.equipment).toEqual(['Bandas', 'Máquinas'])
    choose('Casa')
    await press()
    expect(snapshot().answers.equipment).toEqual(['Bandas'])
    expect(screen.queryByLabelText('Máquinas')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Bandas')).toBeChecked()
  })

  it('vuelve a preguntar por el equipo si la única selección dejó de ser válida', async () => {
    const { snapshot, exit, actions } = mount({
      ...empty, step: 7, answers: { ...example, location: 'Gimnasio', equipment: ['Máquinas'] },
    })
    choose('Casa')
    await press()
    expect(snapshot().answers.equipment).toBeUndefined()
    await press()
    expect(screen.getByRole('alert')).toHaveTextContent('al menos una opción')
    expect(screen.getByLabelText('Sin equipo')).not.toBeChecked()
    await press('Salir')
    expect(exit).toHaveBeenCalledOnce()
    expect(actions).toHaveLength(1)
  })

  it('recupera la primera respuesta pendiente si el paso guardado era posterior', async () => {
    mount({ ...empty, step: 12, answers: { age: 17, gender: 'Masculino', goal: 'Bajar de peso' } })
    expect(screen.getByRole('heading')).toHaveTextContent('objetivo')
    expect(screen.queryByLabelText('Bajar de peso')).not.toBeInTheDocument()
    expect(screen.queryByText('Ver mi plan')).not.toBeInTheDocument()
  })

  it('no comparte la edición local al cambiar de perfil en el mismo paso', () => {
    const props = { onAction: vi.fn(), onExit: vi.fn(), busy: false }
    const view = render(<Questionnaire {...props} snapshot={empty} />)
    setAge('24')
    const other = { ...empty, profile: { id: 'demo-2', name: 'Alex', email: 'alex@example.test' } }
    view.rerender(<Questionnaire {...props} snapshot={other} />)
    expect(screen.getByRole('spinbutton')).toHaveValue(null)
  })

  it('bloquea los controles durante el guardado, conserva la respuesta y permite reintentar', async () => {
    let rejectSave!: () => void
    const pending = new Promise<void>((_, reject) => { rejectSave = () => reject(new Error('Prueba')) })
    const apply = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined)
    const props = { snapshot: empty, onAction: apply, onExit: vi.fn() }
    const view = render(<Questionnaire {...props} busy />)
    expect(screen.getByRole('spinbutton')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Salir' })).toBeDisabled()
    view.rerender(<Questionnaire {...props} busy={false} />)
    setAge('18')
    await press()
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled()
    await press()
    expect(apply).toHaveBeenCalledOnce()
    await act(async () => { rejectSave() })
    expect(screen.getByRole('alert')).toHaveTextContent('Inténtalo de nuevo')
    expect(screen.getByRole('spinbutton')).toHaveValue(18)
    await press()
    expect(apply).toHaveBeenCalledTimes(2)
  })
})
