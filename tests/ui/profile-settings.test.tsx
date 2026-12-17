// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProfileSettings } from '../../src/ui/ProfileSettings'

const unitKey = 'hg-demo-unit:demo-a'
const photoKey = 'hg-demo-photo:demo-a'
const preview = 'data:image/jpeg;base64,QUJD'
const file = new File(['ejemplo'], 'ejemplo.png', { type: 'image/png' })

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

function unit() {
  return screen.getByRole('combobox', { name: 'Unidad de peso' })
}

function choose(value: string) {
  fireEvent.change(unit(), { target: { value } })
}

function upload(image: File) {
  fireEvent.change(screen.getByLabelText('Foto de perfil'), { target: { files: [image] } })
}

// La prueba usa píxeles simulados y no necesita acceder a fotos ni al sistema de archivos.
function mockImage(width: number, height: number) {
  const bitmap = { width, height, close: vi.fn() }
  const decode = vi.fn(async () => bitmap)
  vi.stubGlobal('createImageBitmap', decode)
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(preview)
  return { bitmap, decode, drawImage, encode }
}

describe('Ajustes del perfil de ejemplo', () => {
  it('usa lb por defecto, guarda por perfil y notifica el cambio después de escribirlo', () => {
    localStorage.setItem(unitKey, 'unidad desconocida')
    const changes: (string | null)[] = []
    const listener = () => changes.push(localStorage.getItem(unitKey))
    window.addEventListener('homegym:unit', listener)
    try {
      const view = render(<ProfileSettings profileId="demo-a" />)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(unit()).toHaveValue('lb')
      choose('kg')
      expect(unit()).toHaveValue('kg')
      view.rerender(<ProfileSettings profileId="demo-b" />)
      expect(unit()).toHaveValue('lb')
      expect(localStorage.getItem('hg-demo-unit:demo-b')).toBeNull()
      view.rerender(<ProfileSettings profileId="demo-a" />)
      expect(unit()).toHaveValue('kg')
      choose('lb')
      expect(changes).toEqual(['kg', 'lb'])
    } finally {
      window.removeEventListener('homegym:unit', listener)
    }
  })

  it('ante un error de almacenamiento mantiene la unidad anterior sin notificar un cambio', () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Lectura bloqueada') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Escritura bloqueada') })
    render(<ProfileSettings profileId="demo-a" />)
    choose('kg')
    expect(unit()).toHaveValue('lb')
    expect(screen.getByRole('alert')).toHaveTextContent(/unidad de peso/)
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'homegym:unit' }))
  })

  it.each([
    [1200, 800, 200, 0, 800, 192],
    [600, 900, 0, 150, 600, 192],
    [80, 80, 0, 0, 80, 80],
  ])('recorta al centro una foto de %i × %i y conserva solo la miniatura', async (w, h, x, y, side, size) => {
    const { bitmap, drawImage, encode } = mockImage(w, h)
    const view = render(<ProfileSettings profileId="demo-a" />)
    upload(file)
    expect(await screen.findByRole('img', { name: 'Foto de perfil' })).toHaveAttribute('src', preview)
    expect(drawImage).toHaveBeenCalledWith(bitmap, x, y, side, side, 0, 0, size, size)
    expect(encode.mock.contexts[0]).toMatchObject({ width: size, height: size })
    expect(encode).toHaveBeenCalledWith('image/jpeg', expect.any(Number))
    expect(bitmap.close).toHaveBeenCalledOnce()
    expect(localStorage.length).toBe(1)
    expect(localStorage.getItem(photoKey)).toBe(preview)
    view.rerender(<ProfileSettings profileId="demo-b" />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    view.rerender(<ProfileSettings profileId="demo-a" />)
    expect(screen.getByRole('img')).toHaveAttribute('src', preview)
    fireEvent.click(screen.getByRole('button', { name: 'Quitar foto' }))
    expect(localStorage.getItem(photoKey)).toBeNull()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('ignora enlaces externos y rechaza archivos vacíos, incompatibles o demasiado grandes', () => {
    localStorage.setItem(photoKey, 'https://example.invalid/foto.jpg')
    const { decode } = mockImage(400, 400)
    render(<ProfileSettings profileId="demo-a" />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    const large = new File(['ejemplo'], 'grande.jpg', { type: 'image/jpeg' })
    Object.defineProperty(large, 'size', { value: 11 * 1024 * 1024 })
    for (const invalid of [
      new File([], 'vacia.png', { type: 'image/png' }),
      new File(['ejemplo'], 'ejemplo.svg', { type: 'image/svg+xml' }),
      large,
    ]) {
      upload(invalid)
      expect(screen.getByRole('alert')).toHaveTextContent('10 MB')
    }
    expect(decode).not.toHaveBeenCalled()
  })

  it('mantiene la foto anterior si no puede preparar, guardar o quitar la nueva', async () => {
    const old = 'data:image/jpeg;base64,REVGRw=='
    localStorage.setItem(photoKey, old)
    const { bitmap, encode } = mockImage(400, 400)
    encode.mockImplementationOnce(() => { throw new Error('No se pudo procesar') })
    render(<ProfileSettings profileId="demo-a" />)
    upload(file)
    expect(await screen.findByRole('alert')).toHaveTextContent(/leer la imagen/)
    expect(bitmap.close).toHaveBeenCalledOnce()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Sin espacio') })
    upload(file)
    expect(await screen.findByRole('alert')).toHaveTextContent(/almacenamiento/)
    expect(screen.getByRole('img')).toHaveAttribute('src', old)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('Sin acceso') })
    fireEvent.click(screen.getByRole('button', { name: 'Quitar foto' }))
    expect(screen.getByRole('img')).toHaveAttribute('src', old)
    expect(localStorage.getItem(photoKey)).toBe(old)
  })

  it('descarta una foto pendiente al cambiar de perfil y libera la imagen', async () => {
    const { bitmap, decode } = mockImage(500, 500)
    let resolve!: (image: typeof bitmap) => void
    decode.mockReturnValueOnce(new Promise(done => { resolve = done }))
    const view = render(<ProfileSettings profileId="demo-a" />)
    upload(file)
    expect(screen.getByRole('status')).toHaveTextContent(/Preparando/)
    view.rerender(<ProfileSettings profileId="demo-b" />)
    await act(async () => { resolve(bitmap) })
    expect(bitmap.close).toHaveBeenCalledOnce()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(localStorage.getItem(photoKey)).toBeNull()
    expect(localStorage.getItem('hg-demo-photo:demo-b')).toBeNull()
  })
})
