import { useEffect, useRef, useState } from 'react'
import { Volume2, Square } from 'lucide-react'
import { readWeek } from '../training/week-reader'

export function ListenWeek({ text }: { text: string }) {
  const [state, set] = useState<'idle' | 'reading' | 'error'>('idle')
  const stop = useRef<(() => void) | undefined>(undefined)

  useEffect(() => {
    function hide() {
      stop.current?.()
      set('idle')
    }
    function visibility() { if (document.hidden) hide() }
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', visibility)
      stop.current?.()
    }
  }, [])

  const reading = state === 'reading'
  return <>
    <button className="row" type="button" onClick={() => {
      if (reading) {
        stop.current?.()
        set('idle')
      } else {
        set('reading')
        stop.current = readWeek(text, () => set('idle'), () => set('error'))
      }
    }}>
      {reading ? <Square size={17} /> : <Volume2 size={17} />}
      {reading ? 'Detener lectura' : 'Escuchar resumen'}
    </button>
    {state === 'error' && <p role="status">No se pudo leer el resumen. Verifica que tengas una voz local en español disponible o léelo aquí.</p>}
  </>
}
