// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Updates } from '../../src/updates/Updates'
import { holdUpdates } from '../../src/updates/guard'

const { check, available, select, install } = vi.hoisted(() => ({
  check: vi.fn(),
  available: vi.fn(),
  select: vi.fn(),
  install: vi.fn(),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
}))
vi.mock('../../src/updates/android', () => ({ pollAndroidUpdate: check }))
vi.mock('../../src/updates/native', () => ({
  nativeAndroidUpdateAvailable: available,
  selectAndroidUpdate: select,
  openAndroidInstaller: install,
}))

const release = { version: '0.14.0', url: 'https://updates.example.test/homegym', sha256: 'a'.repeat(64) }
const verifyLabel = 'Verificar APK descargada'
const installLabel = 'Instalar actualización'
const verified = { status: 'verified', ticket: 'apk-de-prueba' }
const button = (name: string) => screen.getByRole('button', { name })
const missingButton = (name: string) => expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
function expectBlocked(name: string) {
  const control = screen.queryByRole('button', { name })
  if (control) expect(control).toBeDisabled()
}

beforeEach(() => {
  vi.stubGlobal('__VERSION__', '0.13.0')
  check.mockResolvedValue({ status: 'available', release })
  available.mockReturnValue(true)
  select.mockResolvedValue(verified)
  install.mockResolvedValue({ status: 'opened' })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function verifyFile() {
  fireEvent.click(await screen.findByRole('button', { name: verifyLabel }))
  await screen.findByRole('button', { name: installLabel })
}

it('verifica el archivo y espera una acción independiente para abrir el instalador', async () => {
  render(<Updates busy={false} />)
  expect(await screen.findByRole('link', { name: 'Descargar HomeGym 0.14.0' })).toHaveAttribute('href', release.url)
  missingButton(installLabel)

  await verifyFile()
  expect(select).toHaveBeenCalledExactlyOnceWith(release)
  expect(install).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(button(installLabel)) })
  expect(install).toHaveBeenCalledExactlyOnceWith(verified.ticket)
})

it('permite volver a elegir después de cancelar o de seleccionar un archivo inválido', async () => {
  select.mockResolvedValueOnce({ status: 'cancelled' })
    .mockRejectedValueOnce(new Error('APK inválida'))
  render(<Updates busy={false} />)
  await screen.findByRole('button', { name: verifyLabel })

  fireEvent.click(button(verifyLabel))
  await screen.findByText(/cancelad|no seleccionaste/i)
  missingButton(installLabel)
  expect(install).not.toHaveBeenCalled()

  fireEvent.click(button(verifyLabel))
  await screen.findByText(/inválid|no se pudo verificar|no coincide|no es válid/i)
  missingButton(installLabel)
  expect(install).not.toHaveBeenCalled()

  await verifyFile()
  expect(select).toHaveBeenCalledTimes(3)
  expect(install).not.toHaveBeenCalled()
})

it('pide una acción explícita si falta el permiso para instalar', async () => {
  const openWindow = vi.spyOn(window, 'open').mockReturnValue(null)
  install.mockResolvedValueOnce({ status: 'permission-required' })
  render(<Updates busy={false} />)
  await verifyFile()
  fireEvent.click(button(installLabel))
  expect(await screen.findByRole('status')).toHaveTextContent(/autoriza.*instalar.*ajustes de android/i)
  expect(install).toHaveBeenCalledExactlyOnceWith(verified.ticket)
  expect(openWindow).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(button(installLabel)) })
  expect(install).toHaveBeenCalledTimes(2)
  expect(install).toHaveBeenLastCalledWith(verified.ticket)
})

it('permite retomar la instalación verificada sin red al volver de Ajustes', async () => {
  install.mockResolvedValueOnce({ status: 'permission-required' })
  render(<Updates busy={false} />)
  await verifyFile()
  fireEvent.click(button(installLabel))
  await screen.findByText(/autoriza.*instalar/i)
  check.mockResolvedValue({ status: 'unreachable' })
  await act(async () => { fireEvent(window, new Event('homegym:android-update-resume')) })
  expect(check).toHaveBeenCalledTimes(2)
  expect(install).toHaveBeenCalledTimes(1)
  await act(async () => { fireEvent.click(button(installLabel)) })
  expect(install).toHaveBeenLastCalledWith(verified.ticket)
  expect(install).toHaveBeenCalledTimes(2)
})

it('retira el botón de una APK verificada si el anuncio deja de estar disponible', async () => {
  render(<Updates busy={false} />)
  await verifyFile()
  check.mockResolvedValue({ status: 'absent' })
  await act(async () => { fireEvent.focus(window) })
  missingButton(verifyLabel)
  missingButton(installLabel)
  expect(install).not.toHaveBeenCalled()
})

it('bloquea las acciones durante el guardado, el entrenamiento y una selección pendiente', async () => {
  let settle!: (value: typeof verified) => void
  select.mockImplementationOnce(() => new Promise(resolve => { settle = resolve }))
  const app = render(<Updates busy />)
  await act(async () => {})
  expectBlocked(verifyLabel)
  expect(select).not.toHaveBeenCalled()

  app.rerender(<Updates busy={false} />)
  const verify = await screen.findByRole('button', { name: verifyLabel })
  fireEvent.click(verify)
  fireEvent.click(verify)
  expect(select).toHaveBeenCalledTimes(1)
  await act(async () => { settle(verified) })
  expect(button(installLabel)).toBeEnabled()

  const installControl = button(installLabel)
  let releaseTraining: (() => void) | undefined
  try {
    await act(async () => {
      releaseTraining = holdUpdates()
      fireEvent.click(installControl)
    })
    expectBlocked(installLabel)
    expect(install).not.toHaveBeenCalled()
  } finally {
    await act(async () => { releaseTraining?.() })
  }
  expect(await screen.findByRole('button', { name: verifyLabel })).toBeEnabled()
})
