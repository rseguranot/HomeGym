// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TrendChart } from '../../src/ui/TrendChart'

afterEach(cleanup)

const names = { weight: 'Peso', waist: 'Cintura', abdomen: 'Abdomen', chest: 'Pecho', arms: 'Brazos', legs: 'Piernas' }
const day = (date: string, value: number, adult = true) => ({ date, adult, weight: { unit: 'kg' as const, value } })

it('ordena por fecha, conserva huecos y excluye valores de menores y fechas futuras', () => {
  render(<TrendChart names={names} today="2026-12-17" unit="kg" records={[
    day('2026-12-17', 70), day('2026-12-01', 72), day('2026-12-05', 71),
    day('2026-12-04', 41, false), day('2026-12-20', 65), day('2026-11-21', 74),
    { date: '2026-12-06', adult: true, measures: { waist: 80 } },
  ]} />)
  const dots = () => Array.from(screen.getByRole('img').querySelectorAll('circle'), node => Number(node.getAttribute('cx')))
  expect(dots()).toEqual([32, 91, 268])
  const range = screen.getByLabelText('Período de la gráfica')
  fireEvent.change(range, { target: { value: 'week' } })
  expect(dots()).toEqual([150])
  expect(screen.getByRole('img').querySelector('polyline')).toBeNull()
  fireEvent.change(range, { target: { value: 'year' } })
  expect(dots()).toHaveLength(4)
  fireEvent.change(screen.getByLabelText('Medida de la gráfica'), { target: { value: 'waist' } })
  expect(dots()).toEqual([150])
  fireEvent.change(range, { target: { value: 'week' } })
  expect(screen.queryByRole('img')).toBeNull()
})

it('representa una serie constante sin inventar variaciones', () => {
  render(<TrendChart names={names} today="2026-12-17" unit="kg"
    records={[day('2026-12-15', 75), day('2026-12-16', 75)]} />)
  expect(screen.getByRole('img').querySelector('polyline')?.getAttribute('points')).toBe('32,88 268,88')
})
