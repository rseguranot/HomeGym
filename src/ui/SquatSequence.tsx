import { useEffect, useEffectEvent, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Coach } from '../contracts'
import './squat-sequence.css'

export const squatExercise = 'Media sentadilla'

type Mode =
  | { kind: 'session'; progress: number }
  | { kind: 'repeat'; durationMs: number }
  | { kind: 'library'; durationMs: number }

type Props = { coach: Coach; mode: Mode; cue: string; fallback?: ReactNode }
const phases = ['Inicio', 'Bajada', 'Subida'] as const
type Phase = 0 | 1 | 2
const reducedQuery = '(prefers-reduced-motion: reduce)'

function subscribeMotion(change: () => void) {
  const query = window.matchMedia?.(reducedQuery)
  query?.addEventListener?.('change', change)
  return () => query?.removeEventListener?.('change', change)
}

function phaseAt(progress: number): Phase {
  if (progress < 1 / 3 || progress >= 1) return 0
  return progress < 2 / 3 ? 1 : 2
}

function loadFrame(src: string) {
  return new Promise<void>((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      if (typeof image.decode === 'function') image.decode().then(resolve, reject)
      else resolve()
    }
    image.onerror = reject
    image.src = src
  })
}

export function SquatSequence(props: Props) {
  return <Sequence key={props.coach} {...props} />
}

function Sequence({ coach, mode, cue, fallback }: Props) {
  const [files] = useState(() => phases.map((_, index) =>
    `/media/sentadilla-secuencia-${coach === 'Sofía' ? 'sofia' : 'leo'}-${index}.webp`))
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [phase, setPhase] = useState<Phase>(0)
  const [playing, setPlaying] = useState(false)
  const reduced = useSyncExternalStore(subscribeMotion,
    () => window.matchMedia?.(reducedQuery).matches ?? false, () => true)
  const kind = mode.kind

  useEffect(() => {
    let current = true
    Promise.all(files.map(loadFrame)).then(
      () => { if (current) setStatus('ready') },
      () => { if (current) setStatus('error') },
    )
    return () => { current = false }
  }, [files])

  const duration = useEffectEvent(() => mode.kind === 'session' ? 0 : mode.durationMs)
  useLayoutEffect(() => {
    if (reduced) {
      setPlaying(false)
      setPhase(0)
      return
    }
    if (status !== 'ready' || (kind !== 'repeat' && !playing)) return
    const ms = duration()
    setPhase(0)
    const timers = [
      setTimeout(() => setPhase(1), ms / 3),
      setTimeout(() => setPhase(2), ms * 2 / 3),
      setTimeout(() => { setPhase(0); setPlaying(false) }, ms),
    ]
    return () => timers.forEach(timer => clearTimeout(timer))
  }, [kind, status, reduced, playing])

  if (status !== 'ready') return fallback ?? null
  const library = kind === 'library'
  const visible = mode.kind === 'session' ? (reduced ? 0 : phaseAt(mode.progress)) : phase

  return (
    <div className="squat-sequence">
      <img src={files[visible]} width={450} height={420}
        alt={`${coach} muestra la media sentadilla. ${cue}`}
        onError={() => setStatus('error')} />
      <span className={library ? 'eyebrow' : 'session-still'}>Guía por fases</span>
      {library && (reduced ? (
        <div role="group" aria-label="Fases de la media sentadilla">
          {([0, 1, 2] as const).map(index => (
            <button key={index} type="button" className="row" aria-pressed={visible === index}
              onClick={() => setPhase(index)}>{phases[index]}</button>
          ))}
        </div>
      ) : <button type="button" className="row" disabled={playing}
        onClick={() => setPlaying(true)}>Reproducir demostración</button>)}
    </div>
  )
}
