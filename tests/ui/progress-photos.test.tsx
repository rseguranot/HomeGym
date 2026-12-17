// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProgressPhotos, type ProgressPhoto, type ProgressPhotosProps } from '../../src/ui/ProgressPhotos'

afterEach(cleanup)

const preview = { state: 'ready', src: '/media/progreso-ejemplo.webp' } as const
const photos: ProgressPhoto[] = [
  { id: 'demo-2', date: '2026-12-17', preview },
  { id: 'demo-1', date: '2026-12-03', preview },
]

function props(): ProgressPhotosProps {
  return {
    photos, selection: { first: 'demo-1', second: 'demo-2' },
    onSelect: vi.fn(), onCompare: vi.fn(), onAdd: vi.fn(), onRetry: vi.fn(), onRemove: vi.fn(),
  }
}

const button = (name: string) => screen.getByRole('button', { name })

it('muestra ambas fechas y delega la selección, comparación, alta y solicitud de eliminación', () => {
  const input = props()
  render(<ProgressPhotos {...input} />)
  expect(screen.getByRole('heading', { name: 'Fotos de Progreso' })).toBeVisible()
  expect(screen.getByRole('img', { name: /Primera foto de progreso del 3 de diciembre/ })).toBeVisible()
  expect(screen.getByRole('img', { name: /Segunda foto de progreso del 17 de diciembre/ })).toBeVisible()
  const first = screen.getByRole('combobox', { name: 'Primera fecha' })
  expect(first).toHaveValue('demo-1')
  expect(screen.getByRole('combobox', { name: 'Segunda fecha' })).toHaveValue('demo-2')
  fireEvent.change(first, { target: { value: '' } })
  expect(input.onSelect).toHaveBeenCalledWith('first', null)
  fireEvent.click(button('Comparar'))
  expect(input.onCompare).toHaveBeenCalledWith('demo-1', 'demo-2')
  fireEvent.click(button('Agregar foto'))
  expect(input.onAdd).toHaveBeenCalledOnce()
  fireEvent.click(button('Eliminar segunda foto'))
  expect(input.onRemove).toHaveBeenCalledWith('demo-2')
})

it('permite integrar la comparación dentro de un modal y bloquea el envío durante una operación', () => {
  render(<ProgressPhotos {...props()} embedded busy />)
  expect(screen.getByRole('region', { name: 'Comparación de fotos' })).toBeVisible()
  expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Primera fecha' })).toBeDisabled()
  expect(button('Comparar')).toBeDisabled()
  expect(button('Agregar foto')).toBeDisabled()
})

it('deshabilita Agregar foto al agotar los ejemplos y mantiene disponible la comparación', () => {
  const input = props()
  render(<ProgressPhotos {...input} addDisabled />)
  expect(button('Agregar foto')).toBeDisabled()
  fireEvent.click(button('Agregar foto'))
  expect(input.onAdd).not.toHaveBeenCalled()
  expect(button('Comparar')).toBeEnabled()
  expect(screen.getByRole('combobox', { name: 'Primera fecha' })).toBeEnabled()
})

it('presenta carga, error recuperable y vacío sin mostrar fotos anteriores', () => {
  const input = props()
  const view = render(<ProgressPhotos {...input} status="loading" />)
  expect(screen.getByRole('status')).toHaveTextContent('Cargando fechas')
  expect(screen.queryByRole('img', { name: /foto de progreso/ })).not.toBeInTheDocument()
  view.rerender(<ProgressPhotos {...input} status="error" />)
  expect(screen.getByRole('alert')).toHaveTextContent('No se pudieron cargar tus fotos')
  fireEvent.click(button('Reintentar'))
  expect(input.onRetry).toHaveBeenCalledExactlyOnceWith()
  view.rerender(<ProgressPhotos {...input} photos={[]} />)
  expect(screen.getByText('Aún no tienes fotos de progreso.')).toBeVisible()
  expect(button('Comparar')).toBeDisabled()
  expect(button('Agregar foto')).toBeEnabled()
})

it('desactiva la comparación cuando falla una imagen y reintenta con su identificador', () => {
  const input = props()
  render(<ProgressPhotos {...input} />)
  fireEvent.error(screen.getByRole('img', { name: /Primera foto de progreso/ }))
  expect(screen.getByRole('alert')).toHaveTextContent('Foto no disponible')
  expect(button('Comparar')).toBeDisabled()
  fireEvent.click(button('Reintentar primera foto'))
  expect(input.onRetry).toHaveBeenCalledWith('demo-1')
})

it('distingue fotos de la misma fecha y exige dos fechas distintas para comparar', () => {
  const input = props()
  render(<ProgressPhotos {...input} photos={photos.map(photo => ({ ...photo, date: '2026-12-03' }))} />)
  expect(screen.getAllByRole('option', { name: /Foto 1/ })).toHaveLength(2)
  expect(screen.getAllByRole('option', { name: /Foto 2/ })).toHaveLength(2)
  expect(button('Comparar')).toBeDisabled()
})
