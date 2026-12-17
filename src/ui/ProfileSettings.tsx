import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { WeightUnit } from '../progress'

const formats = ['image/jpeg', 'image/png', 'image/webp']
const maxBytes = 10 * 1024 * 1024

function read(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

// Solo se guarda la miniatura generada en el dispositivo, sin el archivo original ni sus metadatos.
async function thumbnail(file: File) {
  const bitmap = await createImageBitmap(file)
  try {
    const { width, height } = bitmap
    const side = Math.min(width, height)
    const size = Math.min(side, 192)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const context = canvas.getContext('2d')
    if (!context || !size) throw new Error('Imagen no disponible')
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size)
    const result = canvas.toDataURL('image/jpeg', 0.82)
    if (!result.startsWith('data:image/jpeg;base64,')) throw new Error('Imagen no disponible')
    return result
  } finally {
    bitmap.close()
  }
}

export function ProfileSettings({ profileId }: { profileId: string }) {
  if (!profileId.trim()) return null
  return <Settings key={profileId} profileId={profileId} />
}

function Settings({ profileId }: { profileId: string }) {
  const unitKey = 'hg-demo-unit:' + profileId
  const photoKey = 'hg-demo-photo:' + profileId
  const [unit, setUnit] = useState<WeightUnit>(() => read(unitKey) === 'kg' ? 'kg' : 'lb')
  const [photo, setPhoto] = useState(() => {
    const saved = read(photoKey)
    return saved?.startsWith('data:image/jpeg;base64,') ? saved : null
  })
  const [unitError, setUnitError] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef(0)
  const hint = useId()

  // Si se cierra el perfil o cambia la cuenta, descarta cualquier lectura que siga en curso.
  useLayoutEffect(() => () => { request.current++ }, [])

  function changeUnit(value: string) {
    if ((value !== 'kg' && value !== 'lb') || value === unit) return
    try {
      localStorage.setItem(unitKey, value)
    } catch {
      setUnitError(true)
      return
    }
    setUnit(value)
    setUnitError(false)
    window.dispatchEvent(new Event('homegym:unit'))
  }

  function savePhoto(value: string | null) {
    try {
      if (value) localStorage.setItem(photoKey, value)
      else localStorage.removeItem(photoKey)
      setPhoto(value)
      setPhotoError('')
    } catch {
      setPhotoError('No se pudo actualizar la foto. Revisa el almacenamiento de este dispositivo.')
    }
  }

  async function choosePhoto(file: File) {
    if (!formats.includes(file.type) || !file.size || file.size > maxBytes) {
      setPhotoError('Elige una imagen JPG, PNG o WebP de hasta 10 MB.')
      return
    }
    const id = ++request.current
    setBusy(true)
    setPhotoError('')
    try {
      const image = await thumbnail(file)
      if (request.current === id) savePhoto(image)
    } catch {
      if (request.current === id) setPhotoError('No se pudo leer la imagen. Prueba con otra foto de ejemplo.')
    } finally {
      if (request.current === id) setBusy(false)
    }
  }

  return (
    <>
      <label className="questionnaire-input">
        Unidad de peso
        <select value={unit} onChange={event => changeUnit(event.currentTarget.value)}>
          <option value="lb">Libras (lb)</option>
          <option value="kg">Kilogramos (kg)</option>
        </select>
      </label>
      {unitError && <p role="alert">No se pudo guardar la unidad de peso en este dispositivo.</p>}
      <div aria-busy={busy}>
        {photo && <img src={photo} alt="Foto de perfil" width={96} height={96} />}
        <label className="questionnaire-input">
          Foto de perfil
          <input type="file" accept={formats.join(',')} disabled={busy} aria-describedby={hint}
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void choosePhoto(file)
            }} />
        </label>
        <small id={hint}>Usa una foto de ejemplo. El recorte central se guarda solo en este dispositivo.</small>
        {photo && <button type="button" className="row" disabled={busy} onClick={() => savePhoto(null)}>
          Quitar foto
        </button>}
      </div>
      {busy && <p role="status">Preparando la foto…</p>}
      {photoError && <p role="alert">{photoError}</p>}
    </>
  )
}
