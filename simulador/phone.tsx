import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { RotateCw, RotateCcw, Smartphone, Expand, Shrink } from 'lucide-react'
import { observeTraining, trainingBusy } from '../src/updates/guard'
import { exampleWeek } from './sample'
import { Brand } from '../src/ui/Shared'
import '@fontsource-variable/manrope/index.css'
import '@fontsource/barlow-condensed/latin-800-italic.css'
import '../src/style.css'
import './phone.css'

const sizes = {
  iphone: ['iPhone 14', 390, 844],
  android: ['Android · Pixel 7', 412, 915],
  compact: ['Compacto', 320, 568],
} as const
type Device = keyof typeof sizes
const param = new URLSearchParams(location.search).get('dispositivo')
const initial = param === 'android' || param === 'compact' ? param : 'iphone'

function Simulator() {
  const [device, choose] = useState<Device>(initial)
  const [wait, lock] = useState(false)
  const [blocked, block] = useState(false)
  const [notice, say] = useState('')
  function reload() {
    const doc = frame.current?.contentDocument
    if (doc && !trainingBusy(doc)) frame.current?.contentWindow?.location.reload()
  }
  async function example() {
    if (blocked) return
    lock(true)
    try {
      if (await exampleWeek()) {
        reload()
        say('Revisa el plan en el teléfono.')
      } else say('Ya hay un perfil activo. Conservamos tu avance.')
    } catch {
      say('No se pudo abrir el ejemplo. Recarga la app.')
    } finally {
      lock(false)
    }
  }
  const [wide, rotate] = useState(false)
  const [full, zoom] = useState(false)
  const [space, size] = useState([0, 0])
  const viewport = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const phone = frame.current!
    let stop: (() => void) | undefined
    function listen() {
      stop?.()
      const doc = phone.contentDocument
      if (!doc) return
      const refresh = () => block(trainingBusy(doc))
      stop = observeTraining(refresh, doc)
      refresh()
    }
    listen()
    phone.addEventListener('load', listen)
    return () => {
      stop?.()
      phone.removeEventListener('load', listen)
    }
  }, [])
  const [, x, y] = sizes[device]
  const [width, height] = wide ? [y, x] : [x, y]
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: r }]) => size([r.width, r.height]))
    observer.observe(viewport.current!)
    return () => observer.disconnect()
  }, [])
  const scale = full
    ? 1
    : Math.max(0.05, Math.min(1, (space[0] - 4) / width, (space[1] - 4) / height))
  function setDevice(value: Device) {
    choose(value)
    const url = new URL(location.href)
    url.searchParams.set('dispositivo', value)
    history.replaceState(null, '', url)
  }
  return (
    <>
      <header className="sim-tools">
        <Brand />
        <div className="sim-controls">
          <Smartphone size={18} aria-hidden />
          <select
            aria-label="Dispositivo"
            value={device}
            onChange={(e) => setDevice(e.target.value as Device)}
          >
            {Object.entries(sizes).map(([key, [label]]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
          <output aria-live="polite">
            {width} × {height}
          </output>
          <button
            aria-label="Girar"
            title="Girar pantalla"
            aria-pressed={wide}
            onClick={() => rotate(!wide)}
          >
            <RotateCw size={18} />
          </button>
          <button
            aria-label={full ? 'Ajustar a la ventana' : 'Tamaño real'}
            title={full ? 'Ajustar a la ventana' : 'Tamaño real'}
            onClick={() => zoom(!full)}
          >
            {full ? <Shrink size={17} /> : <Expand size={17} />}{' '}
            {full ? 'Ajustar' : Math.round(scale * 100) + ' %'}
          </button>
          <button
            aria-label="Recargar app"
            title="Recargar app"
            disabled={blocked || wait}
            onClick={reload}
          >
            <RotateCcw size={17} />
          </button>
        </div>
        <span className="badge">Simulador</span>
      </header>
      <div className="sim-stage" ref={viewport}>
        <div
          className="sim-case"
          style={{ width: Math.ceil(width * scale) + 1, height: Math.ceil(height * scale) + 1 }}
        >
          <iframe
            ref={frame}
            title="HomeGym"
            src="/"
            width={width}
            height={height}
            style={{ transform: 'scale(' + scale + ')' }}
          />
        </div>
      </div>
      <footer>
        <span role="status">{notice || 'Vista interactiva · Datos ficticios'}</span>
        <button disabled={wait || blocked} onClick={example}>
          Abrir ejemplo con {import.meta.env.MODE === 'lab' ? 'Alex' : 'Ana'}
        </button>
      </footer>
    </>
  )
}
createRoot(document.getElementById('sim')!).render(<Simulator />)
