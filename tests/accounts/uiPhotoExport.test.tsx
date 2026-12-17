// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountView } from '../../src/contracts/accounts'
import type { PhotoExportCommand, PhotoExportResponses } from '../../src/progress/photos'
import { AccountPanel } from '../../src/ui/accounts/AccountPanel'
import { PhotoExportPanel, type PhotoExportRequest } from '../../src/ui/accounts/PhotoExportPanel'

const first = { date: '2026-12-03', photoId: '00000000-0000-4000-8000-000000000001' }
const second = { date: '2026-12-17', photoId: '00000000-0000-4000-8000-000000000002' }
const image = new Blob(['bytes ficticios de prueba'], { type: 'image/png' })
const create = vi.fn(() => 'blob:foto-ficticia')
const revoke = vi.fn()
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))

function transport() {
  const call = vi.fn<(command: PhotoExportCommand, signal: AbortSignal) =>
    Promise<PhotoExportResponses[keyof PhotoExportResponses]>>()
  return { call, request: call as PhotoExportRequest }
}

beforeEach(() => {
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create
    static revokeObjectURL = revoke
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('pagina en ambas direcciones y descarga un archivo por pulsación', async () => {
  const { call, request } = transport()
  call.mockResolvedValueOnce({ entries: [first], next: first })
    .mockResolvedValueOnce({ entries: [second] })
    .mockResolvedValueOnce({ entry: second, blob: image })
    .mockResolvedValueOnce({ entries: [first], next: first })
  const downloaded: { href: string; name: string }[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloaded.push({ href: this.href, name: this.download })
  })

  render(<PhotoExportPanel request={request} />)
  expect(call).not.toHaveBeenCalled()
  click('Descargar mis fotos')
  await screen.findByRole('button', { name: /Descargar foto del 3 de diciembre/ })
  click('Página siguiente')
  const row = await screen.findByRole('button', { name: /Descargar foto del 17 de diciembre/ })
  expect(screen.queryByRole('button', { name: /Descargar foto del 3 de diciembre/ })).not.toBeInTheDocument()
  expect(create).not.toHaveBeenCalled()

  fireEvent.click(row)
  fireEvent.click(row)
  await screen.findByText('Se inició la descarga de la foto.')
  expect(downloaded).toEqual([{ href: 'blob:foto-ficticia', name: 'homegym-foto-2026-12-17.png' }])
  expect(create).toHaveBeenCalledExactlyOnceWith(image)
  await waitFor(() => expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:foto-ficticia'))
  click('Página anterior')
  await screen.findByRole('button', { name: /Descargar foto del 3 de diciembre/ })
  expect(call.mock.calls.map(([cmd]) => cmd)).toEqual([
    { type: 'exportPage' }, { type: 'exportPage', after: first },
    { type: 'exportFile', photoId: second.photoId }, { type: 'exportPage' },
  ])
})

it('aborta la consulta al cerrar y descarta una respuesta tardía', async () => {
  const { call, request } = transport()
  let finish!: (page: PhotoExportResponses['exportPage']) => void
  call.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce({ entries: [] })
  render(<PhotoExportPanel request={request} />)
  click('Descargar mis fotos')
  expect(screen.getByRole('status')).toHaveTextContent('Consultando fotos')
  const signal = call.mock.calls[0][1]
  click('Cerrar descarga de fotos')
  expect(signal.aborted).toBe(true)
  click('Descargar mis fotos')
  await screen.findByText('Aún no tienes fotos.')
  await act(async () => finish({ entries: [first] }))
  expect(screen.queryByRole('button', { name: /Descargar foto del/ })).not.toBeInTheDocument()
})

it('aborta el archivo al cambiar de titular y nunca crea una URL para la respuesta tardía', async () => {
  const { call, request } = transport()
  let finish!: (file: PhotoExportResponses['exportFile']) => void
  call.mockResolvedValueOnce({ entries: [first] })
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const app = render(<PhotoExportPanel key="cuenta-ficticia-1" request={request} />)
  click('Descargar mis fotos')
  fireEvent.click(await screen.findByRole('button', { name: /Descargar foto del 3 de diciembre/ }))
  const signal = call.mock.calls[1][1]
  app.rerender(<PhotoExportPanel key="cuenta-ficticia-2" request={request} />)
  expect(signal.aborted).toBe(true)
  await act(async () => finish({ entry: first, blob: image }))
  expect(create).not.toHaveBeenCalled()
  expect(button('Descargar mis fotos')).toBeVisible()
})

it('omite la exportación de fotos fuera del piloto aunque se entregue el transporte', () => {
  const { call, request } = transport()
  const view: AccountView = { status: 'inactive', name: 'Cuenta ficticia', email: 'ana@example.test', age: 22 }
  render(<AccountPanel view={view} photoExport={request} send={vi.fn()} logout={vi.fn()} />)
  expect(screen.queryByRole('button', { name: 'Descargar mis fotos' })).not.toBeInTheDocument()
  expect(button('Descargar mi historial')).toBeVisible()
  expect(call).not.toHaveBeenCalled()
})

it('rechaza el archivo cuando difiere la fecha y permite volver a intentarlo', async () => {
  const { call, request } = transport()
  call.mockResolvedValueOnce({ entries: [first] })
    .mockResolvedValueOnce({ entry: { ...first, date: second.date }, blob: image })
    .mockResolvedValueOnce({ entry: first, blob: image })
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  render(<PhotoExportPanel request={request} />)
  click('Descargar mis fotos')
  fireEvent.click(await screen.findByRole('button', { name: /Descargar foto del 3 de diciembre/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo descargar esa foto')
  expect(create).not.toHaveBeenCalled()
  click(/Descargar foto del 3 de diciembre/)
  await screen.findByText('Se inició la descarga de la foto.')
  expect(anchor).toHaveBeenCalledOnce()
})
