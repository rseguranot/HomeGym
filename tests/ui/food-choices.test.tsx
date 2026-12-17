// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Answers } from '../../src/contracts'
import { foodGroups } from '../../src/domain/menu'
import { FoodChoices } from '../../src/ui/questionnaire/FoodChoices'

vi.mock('../../src/ui/questionnaire/FoodImage', () => ({
  FoodImage: ({ food }: { food: string }) => <img alt={food} />,
}))

afterEach(cleanup)

describe('Alimentos que prefieres evitar', () => {
  it('muestra una categoría a la vez y pasa el nombre exacto de cada alimento a su foto', () => {
    const update = vi.fn()
    const submit = vi.fn(event => event.preventDefault())
    const { container } = render(<form onSubmit={submit}><FoodChoices answers={{}} update={update} /></form>)
    const groups = foodGroups()
    expect(container.querySelector('details')).toBeNull()
    expect(screen.getByRole('group', { name: 'Categorías de alimentos' })).toHaveClass('hg-tabs')
    expect(screen.getByRole('button', { pressed: true })).toHaveTextContent(Object.keys(groups)[0])
    for (const [category, options] of Object.entries(groups)) {
      const button = screen.getByRole('button', { name: category })
      fireEvent.click(button)
      expect(screen.getByRole('button', { pressed: true })).toBe(button)
      const grid = screen.getByRole('group', { name: category })
      expect(grid).toHaveClass('hg-cards')
      expect(screen.getAllByRole('checkbox')).toHaveLength(options.length)
      for (const option of options) {
        const box = within(grid).getByRole('checkbox', { name: `Evitar ${option}` })
        expect(box).not.toBeChecked()
        const card = box.closest('label')!
        expect(card).toHaveClass('hg-card')
        expect(card).toHaveTextContent(option)
        expect(within(card).getByRole('img', { name: option })).toBeInTheDocument()
      }
    }
    expect(update).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('recupera, agrega y quita preferencias entre categorías sin cambiar las alergias ni la dieta', () => {
    const original = { allergies: ['Huevo'], diet: 'Variada', dislikedFoods: ['guineíto verde'] }
    const update = vi.fn()
    function Demo() {
      const [answers, setAnswers] = useState<Partial<Answers>>(original)
      return <FoodChoices answers={answers} update={next => { update(next); setAnswers(next) }} />
    }
    render(<Demo />)
    expect(screen.getByLabelText('Evitar guineíto verde')).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Frutas' }))
    fireEvent.click(screen.getByText('guineo maduro'))
    expect(update).toHaveBeenLastCalledWith({ ...original, dislikedFoods: ['guineíto verde', 'guineo maduro'] })
    fireEvent.click(screen.getByRole('button', { name: 'Víveres' }))
    fireEvent.click(screen.getByLabelText('Evitar guineíto verde'))
    expect(update).toHaveBeenLastCalledWith({ ...original, dislikedFoods: ['guineo maduro'] })
    fireEvent.click(screen.getByRole('button', { name: 'Frutas' }))
    expect(screen.getByLabelText('Evitar guineo maduro')).toBeChecked()
    fireEvent.click(screen.getByLabelText('Evitar guineo maduro'))
    expect(update).toHaveBeenLastCalledWith({ ...original, dislikedFoods: [] })
    expect(original.dislikedFoods).toEqual(['guineíto verde'])
  })
})
