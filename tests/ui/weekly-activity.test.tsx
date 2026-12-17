// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Plan } from '../../src/contracts'
import type { AccountResult } from '../../src/contracts/accounts'
import { WeeklyActivity } from '../../src/ui/Training'
import { trainingStore } from '../../src/training'
import { readWeek } from '../../src/training/week-reader'

vi.mock('../../src/training/week-reader', () => ({ readWeek: vi.fn(() => () => {}) }))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks() })

const profile = { id: 'eva', email: 'eva@example.test', name: 'Eva' }
const monday = '2027-01-25'
const workout = { id: 'sesion', minutes: 20, title: 'Fuerza', exercises: ['Media sentadilla'], time: '08:00' }
const plan: Plan = { profileId: profile.id, revision: 1, monday, reason: '', days: [
  { date: monday, meals: [], workout },
] }
const synced: AccountResult = {
  view: { status: 'active', ...profile, snapshot: { profile, active: plan, answers: {}, step: 0, revision: 1 } },
  weeklyFeedback: [{ profileId: profile.id, revision: 2, scheduledDate: monday, workoutId: workout.id,
    endedAtMs: Date.parse(monday + 'T09:00:00Z'), complete: true, feedback: { difficulty: 'Adecuada' },
    activeMs: 121000, recordedReps: 8 }],
}

it('muestra y lee el mismo avance sincronizado si falla la consulta local', async () => {
  vi.spyOn(trainingStore, 'read').mockRejectedValue(new Error('Sin acceso'))
  render(<WeeklyActivity plan={plan} mealsText="Comidas de ejemplo" remote={async () => synced} />)
  expect((await screen.findByRole('alert')).textContent).toContain('sincronizadas')
  expect(screen.getByText(/Completada · 8 repeticiones/)).toBeTruthy()
  expect(screen.getByText(/100 % del plan/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Escuchar resumen' }))
  expect(vi.mocked(readWeek).mock.calls[0][0]).toMatch(/sincronizadas.*100 por ciento.*2 minutos y 1 segundo\b/)
})

it('advierte cuando solo hay información local y conserva el acceso al plan', async () => {
  vi.spyOn(trainingStore, 'read').mockResolvedValue(null)
  render(<WeeklyActivity plan={plan} remote={async () => { throw new Error('Sin red') }}>Preparar semana</WeeklyActivity>)
  expect((await screen.findByRole('alert')).textContent).toContain('este dispositivo')
  expect(screen.getByText(/Preparar semana/)).toBeTruthy()
})
