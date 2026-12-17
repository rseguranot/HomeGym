// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Journal } from '../../src/progress/journal'
import { LocalCoach } from '../../src/ui/LocalCoach'

const read = vi.hoisted(() => vi.fn())
vi.mock('../../src/progress/journal', async original => ({
  ...await original<typeof import('../../src/progress/journal')>(),
  readJournal: read, readUnit: () => 'lb',
}))
vi.mock('../../src/ui/weekSummary', () => ({ useTrainingWeek: () => ({}) }))

const record: Journal = { revision: 1, records: [
  { date: '2024-06-09', adult: true, weight: { value: 160, unit: 'lb' } },
] }
const empty: Journal = { revision: 2, records: [] }
const date = '2024-06-09'
function coach(age: number, profileId = 'ana') {
  return <LocalCoach age={age} date={date} plan={{ profileId, monday: '2024-06-08', revision: 1,
    days: [], reason: '' }} meals={{ food: undefined, error: undefined, refresh: vi.fn(), saved: vi.fn() }} />
}
function ask(question = '¿Cómo va mi peso?') {
  fireEvent.change(screen.getByLabelText('Pregunta sobre tu plan'), { target: { value: question } })
  fireEvent.click(screen.getByText('Consultar'))
}
beforeEach(() => { read.mockReset().mockResolvedValue(record) })
afterEach(cleanup)

it('no abre la bitácora para menores, peticiones de pronóstico o dolor', () => {
  const view = render(coach(17))
  ask()
  expect(screen.getByRole('status')).toHaveTextContent('constancia')
  view.unmount()
  render(coach(25))
  ask('¿Cuántas libras voy a bajar?')
  ask('Me duele la cintura')
  expect(screen.getByRole('status')).toHaveTextContent('molestia')
  expect(read).not.toHaveBeenCalled()
})

it('una consulta tardía no filtra la información de otro perfil', async () => {
  let finish!: (value: Journal) => void
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve })).mockResolvedValueOnce(empty)
  const view = render(coach(30))
  ask()
  expect(read).toHaveBeenCalledWith('ana')
  view.rerender(coach(32, 'juan'))
  await act(async () => { finish(record) })
  expect(screen.getByRole('status')).not.toHaveTextContent('160')
})

it('al borrar los datos descarta la cifra y permite reintentar si una lectura falla', async () => {
  render(coach(30))
  ask()
  await screen.findByText(/160\s*lb/)
  read.mockResolvedValueOnce(empty)
  await act(async () => { window.dispatchEvent(new Event('homegym:journal')) })
  expect(screen.getByRole('status')).not.toHaveTextContent('160')
  read.mockRejectedValueOnce(new Error('privado'))
  ask()
  await screen.findByText(/No pude leer tu bitácora/)
  ask()
  await screen.findByText(/160\s*lb/)
})

it('al preguntar por dos medidas omite el peso incluso si falta una de las medidas', async () => {
  read.mockResolvedValue({ revision: 2, records: [{ ...record.records[0], measures: { arms: 32 } }] })
  render(coach(30))
  ask('¿Cómo van mis brazos y piernas?')
  await screen.findByText(/32 cm/)
  expect(screen.getByRole('status')).toHaveTextContent('registros de piernas')
  expect(screen.getByRole('status')).not.toHaveTextContent(/160|peso/)
})
