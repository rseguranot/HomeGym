// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Training } from '../../src/ui/Training'
import { trainingStore } from '../../src/training'
import { generatePlan } from '../../src/domain/plan'
import { example } from '../domain/example'

vi.mock('../../src/training/time-suggestion', () => ({ shorterToday: () => 10 }))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function mount(index: number) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 14, 8))
  const profile = { id: 'ana', name: 'Ana', email: 'ana@example.test' }
  const active = generatePlan(profile.id, example, 1)
  const snapshot = { profile, active, revision: 1, answers: example, step: 0 }
  const { date, workout } = active.days[index]
  vi.spyOn(trainingStore, 'read').mockResolvedValue(null)
  vi.spyOn(trainingStore, 'finished').mockResolvedValue([])
  render(<Training snapshot={snapshot} date={date} workout={workout!} />)
  return active
}

it('propone acortar sin iniciar la rutina ni cambiar el plan, y permite deshacer', async () => {
  const active = mount(0)
  const apply = await screen.findByText('Probar 10 minutos solo hoy')
  const duration = screen.getByLabelText('Minutos disponibles')
  expect(duration).toHaveValue(20)
  fireEvent.click(apply)
  expect(duration).toHaveValue(10)
  expect(active.days[0].workout?.minutes).toBe(20)
  expect(active.days[2].workout?.minutes).toBe(20)
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByText('Volver a 20 minutos'))
  expect(duration).toHaveValue(20)
})

it('no consulta otros cierres al explorar una fecha distinta de hoy', async () => {
  mount(2)
  await screen.findByText('Ajustar solo esta sesión')
  expect(trainingStore.finished).not.toHaveBeenCalled()
  expect(screen.queryByText(/solo hoy/)).toBeNull()
})
