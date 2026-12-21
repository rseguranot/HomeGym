// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AccountRejection } from '../../src/contracts/accounts'
import type { PhotoCommand } from '../../src/progress/photos'
import { PrivateProgressPhotos, type ProgressPhotoRequest } from '../../src/ui/PrivateProgressPhotos'

const own = { profileId: 'ficticio', familyId: 'familia', kind: 'photo' as const }
const first = { ...own, photoId: 'a', date: '2024-02-27' }
const second = { ...own, photoId: 'b', date: '2024-02-28' }
const third = { ...own, photoId: 'c', date: '2024-02-29' }
const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC'), c => c.charCodeAt(0))
const file = new File([png], 'ejemplo.png', { type: 'image/png' })
const url = vi.fn<(blob: Blob) => string>()
const revoke = vi.fn()
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const select = (slot: string, id: string) => fireEvent.change(screen.getByRole('combobox', { name: slot }), { target: { value: id } })

beforeEach(() => {
  url.mockReset().mockImplementation(() => 'blob:ficticio-' + url.mock.calls.length)
  revoke.mockClear()
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: url, revokeObjectURL: revoke }))
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
  }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function fixture() {
  let list = [first, second, third]
  let reservations = 0
  const attempt = vi.fn()
  const transport = vi.fn(async (command: PhotoCommand, _signal: AbortSignal) => {
    switch (command.type) {
      case 'list': return list
      case 'read': return { entry: list.find(entry => entry.photoId === command.photoId), blob: file }
      case 'reserve': return { ...own, photoId: 'reserva-' + ++reservations, date: command.date }
      case 'confirm': {
        await attempt(command)
        const entry = { ...own, photoId: command.photoId, date: '2024-02-26' }
        list = [...list.filter(item => item.photoId !== entry.photoId), entry]
        return entry
      }
      case 'remove':
        list = list.filter(entry => entry.photoId !== command.photoId)
        return { pending: true }
    }
  })
  const request = transport as ProgressPhotoRequest
  const calls = (type: PhotoCommand['type']) => transport.mock.calls.filter(([command]) => command.type === type)
  return { request, transport, calls, attempt }
}

async function open(request: ProgressPhotoRequest) {
  const rendered = render(<PrivateProgressPhotos request={request} />)
  click('Fotos de Progreso')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Agregar foto' })).toBeEnabled())
  return rendered
}

it('lista al abrir y descarga solo las fotos seleccionadas, revocando cada URL al cambiar o salir', async () => {
  const { request, calls, transport } = fixture()
  const view = render(<PrivateProgressPhotos request={request} />)
  expect(transport).not.toHaveBeenCalled()
  click('Fotos de Progreso')
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Primera fecha' })).toBeEnabled())
  expect(calls('list')).toHaveLength(1)
  expect(calls('read')).toHaveLength(0)
  select('Primera fecha', 'a')
  await screen.findByRole('img', { name: /Primera foto/ })
  select('Segunda fecha', 'b')
  await screen.findByRole('img', { name: /Segunda foto/ })
  click('Comparar')
  expect(screen.getByText(/Comparas las fotos/)).toBeVisible()
  select('Primera fecha', 'c')
  await waitFor(() => expect(calls('read')).toHaveLength(3))
  await waitFor(() => expect(url).toHaveBeenCalledTimes(3))
  expect(revoke).toHaveBeenCalledWith('blob:ficticio-1')
  expect(calls('read')[0][1].aborted).toBe(true)
  click('Cerrar')
  expect(revoke.mock.calls.flat().sort()).toEqual(['blob:ficticio-1', 'blob:ficticio-2', 'blob:ficticio-3'])
  expect(calls('read').every(([, signal]) => signal.aborted)).toBe(true)
  click('Fotos de Progreso')
  await waitFor(() => expect(calls('list')).toHaveLength(2))
  view.unmount()
  expect(calls('list')[1][1].aborted).toBe(true)
})

it('descarta una lectura tardía al cambiar el cliente de sesión', async () => {
  const { request, transport, calls } = fixture()
  const view = await open(request)
  let done!: (value: { entry: typeof first; blob: File }) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
  select('Primera fecha', 'a')
  await waitFor(() => expect(calls('read')).toHaveLength(1))
  view.rerender(<PrivateProgressPhotos request={fixture().request} />)
  await act(async () => { done({ entry: first, blob: file }) })
  expect(calls('read')[0][1].aborted).toBe(true)
  expect(url).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('retira las vistas previas al retomar y conserva solo las fechas vigentes', async () => {
  const { request, calls, transport } = fixture()
  await open(request)
  select('Primera fecha', 'a')
  await screen.findByRole('img', { name: /Primera foto/ })
  select('Segunda fecha', 'b')
  await screen.findByRole('img', { name: /Segunda foto/ })
  click('Comparar')
  let reply!: (value: typeof first[]) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { reply = resolve }))
  act(() => {
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('pageshow'))
  })
  expect(screen.getByText('Cargando fechas…')).toBeVisible()
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.queryByText(/Comparas las fotos/)).toBeNull()
  expect(revoke.mock.calls.flat()).toEqual(['blob:ficticio-1', 'blob:ficticio-2'])
  expect(calls('list')).toHaveLength(2)
  await act(async () => { reply([second, third]) })
  expect(screen.getByRole('combobox', { name: 'Primera fecha' })).toHaveValue('')
  expect(screen.getByRole('combobox', { name: 'Segunda fecha' })).toHaveValue('b')
  expect(await screen.findByRole('img', { name: /Segunda foto/ })).toHaveAttribute('src', 'blob:ficticio-3')
  expect(calls('read').map(([command]) => command)).toEqual([
    { type: 'read', photoId: 'a' }, { type: 'read', photoId: 'b' }, { type: 'read', photoId: 'b' },
  ])
})

it('vuelve a consultar al recuperar la red aunque la consulta anterior siga pendiente', async () => {
  const { request, calls, transport } = fixture()
  await open(request)
  select('Primera fecha', 'a')
  await screen.findByRole('img', { name: /Primera foto/ })
  let stale!: (value: typeof first[]) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { stale = resolve }))
  fireEvent(window, new Event('focus'))
  transport.mockResolvedValueOnce([second])
  fireEvent(window, new Event('online'))
  await waitFor(() => expect(calls('list')).toHaveLength(3))
  expect(calls('list')[1][1].aborted).toBe(true)
  await act(async () => { stale([first, second, third]) })
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByRole('combobox', { name: 'Primera fecha' })).toHaveValue('')
  expect(screen.getAllByRole('option').map(option => (option as HTMLOptionElement).value)).toEqual(['', 'b', '', 'b'])
})

it('valida el día y el archivo y reintenta la confirmación con la misma reserva y contenido', async () => {
  const { request, calls, attempt } = fixture()
  attempt.mockRejectedValueOnce(new Error('Respuesta perdida'))
  attempt.mockRejectedValueOnce(new AccountRejection(409, 'La confirmación aún está en curso.'))
  await open(request)
  click('Agregar foto')
  const day = screen.getByLabelText('Fecha de la foto')
  const image = screen.getByLabelText('Archivo de foto')
  fireEvent.change(day, { target: { value: '9999-01-01' } })
  click('Guardar foto')
  expect(screen.getByRole('alert')).toHaveTextContent('fecha válida')
  fireEvent.change(day, { target: { value: '2024-02-26' } })
  for (const invalid of [
    new File(['falso'], 'falso.svg', { type: 'image/svg+xml' }),
    new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'grande.png', { type: 'image/png' }),
  ]) {
    fireEvent.change(image, { target: { files: [invalid] } })
    click('Guardar foto')
    expect(screen.getByRole('alert')).toHaveTextContent('JPEG o PNG')
  }
  fireEvent.change(image, { target: { files: [new File(['falso'], 'falso.png', { type: 'image/png' })] } })
  click('Guardar foto')
  await screen.findByText(/No se pudo guardar/)
  expect(calls('reserve')).toHaveLength(0)
  fireEvent.change(image, { target: { files: [file] } })
  click('Guardar foto')
  await waitFor(() => expect(calls('confirm')).toHaveLength(1))
  await screen.findByText(/No se pudo guardar/)
  click('Guardar foto')
  await waitFor(() => expect(calls('confirm')).toHaveLength(2))
  await screen.findByText(/No se pudo guardar/)
  click('Guardar foto')
  await screen.findByText('Foto guardada.')
  expect(calls('reserve')).toHaveLength(1)
  expect(calls('confirm')).toHaveLength(3)
  expect(calls('confirm')[0][0]).toEqual(calls('confirm')[1][0])
  expect(calls('confirm')[0][0]).toEqual(calls('confirm')[2][0])
  await waitFor(() => expect(calls('list')).toHaveLength(2))
})

it.each([404, 410])('renueva una reserva no disponible (%i) solo cuando el titular vuelve a pulsar Guardar foto', async status => {
  const { request, calls, attempt } = fixture()
  attempt.mockRejectedValueOnce(new AccountRejection(status, 'La reserva ya no está disponible.'))
  await open(request)
  click('Agregar foto')
  fireEvent.change(screen.getByLabelText('Fecha de la foto'), { target: { value: '2024-02-26' } })
  fireEvent.change(screen.getByLabelText('Archivo de foto'), { target: { files: [file] } })
  click('Guardar foto')
  expect(await screen.findByRole('alert')).toHaveTextContent('Pulsa Guardar foto para volver a intentar.')
  expect(calls('reserve')).toHaveLength(1)
  expect(calls('confirm')).toHaveLength(1)
  click('Guardar foto')
  await screen.findByText('Foto guardada.')
  expect(calls('reserve').map(([command]) => command)).toEqual([
    expect.objectContaining({ date: '2024-02-26' }), expect.objectContaining({ date: '2024-02-26' }),
  ])
  expect(calls('confirm').map(([command]) => command)).toEqual([
    expect.objectContaining({ photoId: 'reserva-1', format: 'png', base64: btoa(String.fromCharCode(...png)) }),
    expect.objectContaining({ photoId: 'reserva-2', format: 'png', base64: btoa(String.fromCharCode(...png)) }),
  ])
})

it('requiere confirmación de borrado, anula la vista previa y actualiza la lista aunque la limpieza siga pendiente', async () => {
  const { request, calls } = fixture()
  await open(request)
  select('Primera fecha', 'a')
  await screen.findByRole('img', { name: /Primera foto/ })
  click('Eliminar primera foto')
  expect(calls('remove')).toHaveLength(0)
  click('Cancelar')
  click('Eliminar primera foto')
  click('Confirmar eliminación')
  await screen.findByText(/borrado sigue pendiente/)
  expect(calls('remove')).toHaveLength(1)
  await waitFor(() => expect(calls('list')).toHaveLength(2))
  expect(screen.queryByRole('img')).toBeNull()
  expect(revoke).toHaveBeenCalledWith('blob:ficticio-1')
})

it('permite repetir el listado y cancela el alta antes de confirmar si se cierra el diálogo', async () => {
  const { request, calls, transport } = fixture()
  transport.mockRejectedValueOnce(new Error('Sin conexión'))
  render(<PrivateProgressPhotos request={request} />)
  click('Fotos de Progreso')
  await screen.findByText('No se pudieron cargar tus fotos.')
  click('Reintentar')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Agregar foto' })).toBeEnabled())
  click('Agregar foto')
  let done!: (value: typeof first) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
  fireEvent.change(screen.getByLabelText('Archivo de foto'), { target: { files: [file] } })
  click('Guardar foto')
  await waitFor(() => expect(calls('reserve')).toHaveLength(1))
  click('Cerrar')
  await act(async () => { done(first) })
  expect(calls('reserve')[0][1].aborted).toBe(true)
  expect(calls('confirm')).toHaveLength(0)
})
