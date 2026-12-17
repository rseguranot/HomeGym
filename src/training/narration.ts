import { useCallback, useEffect, useRef, useState } from 'react'
import { readWeek } from './week-reader'

type Reading = { stop?: () => void }

/** Invocar toggle desde un gesto. Cambiar de pregunta o de guía nunca inicia otra lectura. */
export function useNarration(text: string) {
  const [state, setState] = useState<'idle' | 'reading' | 'error'>('idle')
  const current = useRef<Reading | null>(null)

  const stop = useCallback(() => {
    const reading = current.current
    current.current = null
    reading?.stop?.()
    setState('idle')
  }, [])

  useEffect(() => stop, [text, stop])
  useEffect(() => {
    if (state !== 'reading') return
    function visibility() { if (document.hidden) stop() }
    window.addEventListener('pagehide', stop)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pagehide', stop)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [state, stop])

  function toggle() {
    if (current.current) return stop()
    // readWeek puede avisar del fallo antes de devolver la función de detener.
    const reading: Reading = {}
    current.current = reading
    setState('reading')
    function finish(result: 'idle' | 'error') {
      if (current.current !== reading) return
      current.current = null
      setState(result)
    }
    reading.stop = readWeek(text, () => finish('idle'), () => finish('error'))
  }

  return { state, reading: state === 'reading', error: state === 'error', toggle, stop }
}
