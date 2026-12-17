import { useEffect, useRef, useState, type SyntheticEvent } from 'react'
import { Mic, MicOff, Pause, Play, RotateCcw, Volume2, X } from 'lucide-react'
import type { beginDeviceWorkout } from '../integration/device-workout'
import {
  playback, sessionSummary, voiceCommand, type Command, type Feedback, type Session, type SessionSummary,
  type SetRecord,
} from '../training'
import { alternativeFor } from '../training/plan'
import { Brand, Modal } from './Shared'
import './session-player.css'

type Device = Awaited<ReturnType<typeof beginDeviceWorkout>>
type Props = {
  session: Session
  command: (action: Command) => void
  exit: () => void
  device: Device
  error: string
  notice: string
}
type Current = NonNullable<ReturnType<typeof playback>>

// React propaga la cancelación de los diálogos internos al diálogo que aloja la sesión.
const dialogEvents = { onCancel: (event: SyntheticEvent) => event.stopPropagation() }

// Mostrar la acción solo cuando el motor de entrenamiento reconozca esta orden.
const skipSeries = voiceCommand('omitir serie')

// Solo se permite una foto si coinciden el movimiento actual y el coach.
type Guide = { group: string; cue: string; photo?: 'sentadilla' | 'hombros' }
function coreGuide(cue: string): Guide {
  return { group: 'Abdomen', cue: cue + ' Si sientes dolor, detente.' }
}

const guides: Record<string, Guide> = {
  'Plancha de rodillas': coreGuide(
    'Apoya los antebrazos y las rodillas. Coloca los codos debajo de los hombros. Mantén la cabeza, la espalda y la cadera alineadas. Respira con calma.',
  ),
  'Plancha frontal': coreGuide(
    'Apóyate en los antebrazos y las puntas de los pies. Mantén los codos debajo de los hombros y el cuerpo alineado. Sigue respirando.',
  ),
  'Abdominal corto': coreGuide(
    'Boca arriba, dobla las rodillas y apoya los pies. Cruza los brazos sobre el pecho. Eleva un poco los hombros sin forzar el cuello y baja despacio.',
  ),
  'Bicicleta abdominal': coreGuide(
    'Boca arriba, acerca una rodilla al hombro contrario mientras estiras la otra pierna. Gira el torso sin tirar del cuello y alterna los lados.',
  ),
  'Escalador de montaña': coreGuide(
    'Apoya las manos debajo de los hombros y extiende las piernas. Acerca una rodilla al pecho, vuelve y cambia de lado. Mantén la cadera estable.',
  ),
  'Elevación de piernas': coreGuide(
    'Boca arriba, apoya los brazos a los lados. Eleva las piernas con las rodillas algo flexionadas. Baja despacio sin arquear la espalda.',
  ),
  'Giro ruso sin peso': coreGuide(
    'Siéntate con las rodillas flexionadas y los pies apoyados. Mantén la espalda recta y gira el torso suavemente de un lado al otro.',
  ),
  'Media sentadilla': {
    group: 'Cuádriceps', photo: 'sentadilla',
    cue: 'Lleva la cadera hacia atrás y flexiona un poco las rodillas. Mantén los talones apoyados y vuelve a subir.',
  },
  'Movilidad de hombros': {
    group: 'Hombros', photo: 'hombros',
    cue: 'Extiende los brazos a los lados a la altura de los hombros. Dibuja círculos pequeños con las manos y cambia de sentido.',
  },
  'Marcha en el sitio': {
    group: 'Piernas', cue: 'Sin avanzar, levanta un pie y luego el otro. Acompaña cada paso con el brazo contrario.',
  },
  'Bisagra de cadera': {
    group: 'Glúteos e isquiotibiales',
    cue: 'Flexiona apenas las rodillas. Lleva la cadera hacia atrás con la espalda recta y vuelve a ponerte de pie.',
  },
  'Elevación de talones': {
    group: 'Pantorrillas', cue: 'De pie, eleva los talones sin despegar la parte delantera de los pies. Baja despacio.',
  },
  'Puente de glúteos en el piso': {
    group: 'Glúteos', cue: 'Boca arriba, flexiona las rodillas y apoya los pies. Eleva la cadera hasta alinear hombros, cadera y rodillas. Baja despacio.',
  },
  'Prensa de piernas en máquina': {
    group: 'Cuádriceps y glúteos', cue: 'Apoya la espalda en el respaldo y los pies en la plataforma. Empuja sin bloquear las rodillas y vuelve despacio.',
  },
  'Flexión en la pared': {
    group: 'Pectorales y tríceps', cue: 'Apoya las manos en la pared a la altura del pecho. Flexiona los codos para acercarte y empuja para volver, con el cuerpo alineado.',
  },
  'Remo con mancuernas': {
    group: 'Espalda', cue: 'Inclina el torso desde la cadera. Lleva las mancuernas hacia la cintura con los codos cerca del cuerpo y baja despacio.',
  },
  'Curl de bíceps de pie con mancuernas': {
    group: 'Bíceps', cue: 'De pie, mantén los codos junto al torso. Con las palmas hacia delante, acerca las mancuernas a los hombros y baja despacio.',
  },
  'Remo con banda elástica': {
    group: 'Espalda', cue: 'Con la banda sujeta delante de ti, lleva los codos hacia atrás junto al torso. Regresa sin soltar la tensión de golpe.',
  },
  'Remo en máquina': {
    group: 'Espalda', cue: 'Con el torso estable, lleva las empuñaduras hacia el abdomen. Acerca los omóplatos y extiende los brazos despacio.',
  },
  'Pasos laterales': {
    group: 'Piernas y glúteos', cue: 'Da un paso hacia un lado y acerca el otro pie sin cruzarlo. Repite hacia el lado contrario.',
  },
  'Elevación alterna de rodillas': {
    group: 'Flexores de cadera', cue: 'Con el torso erguido, eleva una rodilla hacia el pecho. Baja el pie y cambia de lado.',
  },
  'Pasos laterales con banda elástica': {
    group: 'Glúteos', cue: 'Con la banda por encima de las rodillas, flexiónalas un poco. Da pasos laterales cortos sin perder la tensión y cambia de lado.',
  },
  'Saltos laterales': {
    group: 'Piernas', cue: 'Con los pies juntos, salta una distancia corta hacia un lado. Aterriza con las rodillas flexionadas y vuelve al otro lado.',
  },
  'Vuelta a la calma': {
    group: 'Cuerpo completo', cue: 'Camina despacio en el sitio. Relaja los hombros y reduce el ritmo de los pasos poco a poco.',
  },
}

function Demonstration({ exercise, coach, demo }: {
  exercise: string
  coach: Session['plan']['coach']
  demo: boolean
}) {
  const guide = guides[exercise]
  const [failed, setFailed] = useState(false)
  const photo = guide?.photo && !failed && !demo
  return (
    <>
      <div className="session-guide">
        {photo ? (
          <>
            <img
              src={`/media/${guide.photo}-${coach === 'Sofía' ? 'sofia' : 'leo'}.webp`}
              alt={`${coach} muestra el ejercicio ${exercise}. ${guide.cue}`}
              onError={() => setFailed(true)}
            />
            <span className="session-still">Demo · Imagen fija</span>
          </>
        ) : (
          <div className="session-cue">
            <span className="eyebrow">Demo sin video</span>
            <p>{guide?.cue ?? 'No hay guía para este movimiento. Pausa la sesión para revisar el ejercicio.'}</p>
          </div>
        )}
        <strong className="session-coach">{coach}</strong>
      </div>
      {guide && <div className="session-group">{guide.group}</div>}
    </>
  )
}

function time(ms: number) {
  const seconds = Math.ceil(ms / 1000)
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

function Counter({ current, session }: { current: Current; session: Session }) {
  const set = current.kind === 'work' ? current.set : null
  const totalMs = session.plan.blocks[session.blockIndex].durationMs + session.extraRestMs
  return (
    <div className="session-count">
      {set ? (
        <>
          <div aria-hidden="true">{set.coached} / {set.target}</div>
          <div className="session-segments" role="progressbar" aria-label="Repeticiones guiadas"
            aria-valuenow={set.coached} aria-valuemin={0} aria-valuemax={set.target}
            aria-valuetext={`${set.coached} de ${set.target}`}>
            {Array.from({ length: set.target }, (_, index) => (
              <span key={index} className={index < set.coached ? 'counted' : undefined} />
            ))}
          </div>
        </>
      ) : (
        <>
          <div role="timer" aria-label="Tiempo restante">{time(current.remainingMs)}</div>
          <progress aria-label="Tiempo transcurrido" max={totalMs} value={session.positionMs} />
        </>
      )}
    </div>
  )
}

function RestCorrection({ set, command }: { set: SetRecord; command: Props['command'] }) {
  return (
    <>
      <strong>{set.movements.at(-1)?.exercise}</strong>
      <p role="status">Meta {set.target} · Guiadas {set.coached}
        {set.corrected !== null && <> · Registradas {set.corrected}</>}
      </p>
      <form onSubmit={event => {
        event.preventDefault()
        const reps = Number(new FormData(event.currentTarget).get('reps'))
        command({ type: 'correct', reps })
      }}>
        <label htmlFor="session-reps">Repeticiones realizadas</label>
        <div>
          <input key={set.corrected} id="session-reps" name="reps" type="number" inputMode="numeric" required
            min={0} max={999} step={1} defaultValue={set.corrected ?? set.coached}
            onFocus={event => event.currentTarget.select()} />
          <button className="primary" type="submit">Corregir</button>
        </div>
      </form>
    </>
  )
}

function Volume({ device, close }: { device: Device; close: () => void }) {
  const [levels, setLevels] = useState(() => device.volumes)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  return (
    <Modal title="Volumen" close={close}>
      <form onSubmit={async event => {
        event.preventDefault()
        setSaving(true)
        try {
          await device.setVolumes(levels)
          close()
        } catch {
          setSaving(false)
          setFailed(true)
        }
      }}>
        {(['voice', 'music'] as const).map(track => {
          const label = track === 'voice' ? 'Voz del coach' : 'Música'
          const value = Math.round(levels[track] * 100)
          return (
            <label key={track}>{label} · {value} %
              <input type="range" aria-label={label} aria-valuetext={value + ' %'} min={0} max={100}
                value={value} disabled={saving} onChange={event =>
                  setLevels({ ...levels, [track]: event.currentTarget.valueAsNumber / 100 })} />
            </label>
          )
        })}
        {device.musicIssue && <p>{device.musicIssue}</p>}
        {failed && <p role="alert">No se pudo guardar el volumen. Vuelve a intentarlo.</p>}
        <button className="large primary" disabled={saving}>Guardar volumen</button>
      </form>
    </Modal>
  )
}

function FeedbackForm({ complete, command }: { complete: boolean; command: Props['command'] }) {
  const [feeling, setFeeling] = useState('')
  return (
    <form onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const difficulty = data.get('difficulty') as Feedback['difficulty']
      const short = data.get('short')
      if (!feeling.trim() || !difficulty) return
      command({ type: 'feedback', feedback: {
        feeling: feeling.trim(), difficulty, ...(short && { shortOnTime: short === 'yes' }),
      } })
    }}>
      <label>¿Cómo te sentiste?
        <textarea required maxLength={320} value={feeling} rows={3}
          onChange={event => setFeeling(event.currentTarget.value)} />
      </label>
      <fieldset>
        <legend>¿Qué tal la dificultad?</legend>
        {(['Fácil', 'Adecuada', 'Muy difícil'] as const).map(value => (
          <label key={value} className="questionnaire-option">
            <input type="radio" name="difficulty" value={value} required />{value}
          </label>
        ))}
      </fieldset>
      {!complete && (
        <fieldset>
          <legend>¿Te faltó tiempo? (opcional)</legend>
          <label className="questionnaire-option"><input type="radio" name="short" value="yes" />Sí</label>
          <label className="questionnaire-option"><input type="radio" name="short" value="no" />No</label>
        </fieldset>
      )}
      <button className="large primary" disabled={!feeling.trim()}>Guardar valoración</button>
    </form>
  )
}

function Results({ summary, command, exit }: {
  summary: SessionSummary; command: Props['command']; exit: () => void
}) {
  const { feedback, complete } = summary
  return (
    <div className="session-results">
      <h1 tabIndex={-1}>{feedback ? 'Resumen del entrenamiento' : 'Tu valoración'}</h1>
      <div className="panel">
        <h2>{complete ? 'Sesión completa' : 'Cierre anticipado'}</h2>
        <div className="row">Tiempo activo <b>{time(summary.activeMs)}</b></div>
        {summary.plannedSets > 0 && (
          <>
            <div className="row">Series guiadas completas <b>{summary.completedSets} de {summary.plannedSets}</b></div>
            <div className="row">Meta de repeticiones <b>{summary.targetReps}</b></div>
            <div className="row">Repeticiones guiadas <b>{summary.coachedReps}</b></div>
            <div className="row">Repeticiones registradas <b>{summary.recordedReps}</b></div>
          </>
        )}
      </div>
      {feedback ? (
        <>
          <h3>Tu valoración · {feedback.difficulty}</h3>
          <p>{feedback.feeling}</p>
          {summary.suggestion === 'shorter' && <p>{summary.coach} sugiere probar una sesión más corta.</p>}
          {summary.suggestion === 'easier' && <p>{summary.coach} sugiere probar una sesión más fácil.</p>}
          <button className="large primary" onClick={exit}>Volver al calendario</button>
        </>
      ) : <FeedbackForm complete={complete} command={command} />}
    </div>
  )
}

function Voice({ device, notice, current }: Pick<Props, 'device' | 'notice'> & { current: Current }) {
  const [state, setState] = useState<'off' | 'pending' | 'on' | 'failed'>('off')
  const request = useRef(0)
  const active = state === 'on' || state === 'pending'
  const hint = !current.running ? 'Di «reanudar» o «terminar entrenamiento».'
    : current.kind === 'work' && current.rate > 0.5 ? 'Di «pausa» o «más despacio».'
    : 'Di «pausa» o «tengo una molestia».'
  useEffect(() => {
    function reset() {
      request.current++
      setState('off')
    }
    function visibility() {
      if (document.hidden) reset()
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', reset)
    return () => {
      request.current++
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', reset)
      device.stopListening()
    }
  }, [device])
  useEffect(() => {
    if (notice) setState('off')
  }, [notice])
  async function toggle() {
    const id = ++request.current
    if (active) {
      device.stopListening()
      setState('off')
      return
    }
    setState('pending')
    try {
      const enabled = await device.listen()
      if (id === request.current) setState(enabled ? 'on' : 'failed')
    } catch {
      if (id === request.current) setState('failed')
    }
  }
  return (
    <>
      <button className="icon" type="button" aria-label={active ? 'Desactivar control por voz' : 'Activar control por voz'}
        aria-pressed={active} onClick={toggle}>
        {active ? <Mic aria-hidden /> : <MicOff aria-hidden />}
      </button>
      <span role="status" className="session-voice">
        {state === 'pending' && 'Comprobando el micrófono…'}
        {state === 'on' && `Escucha local activada. ${hint}`}
        {state === 'failed' && !notice && 'Escucha no disponible. Usa los botones de la sesión.'}
      </span>
    </>
  )
}

function pauseText({ mode, plan, blockIndex }: Session) {
  if (mode.type === 'demo') return plan.blocks[blockIndex].kind === 'hold'
    ? 'Demostración · Tiempo en pausa' : 'Demostración · Conteo en pausa'
  if (mode.type !== 'paused') return ''
  switch (mode.reason) {
    case 'discomfort': return 'Pausa por molestia. Continúa solo si te sientes bien.'
    case 'closed': return 'Sesión recuperada en pausa'
    case 'changed': return 'Ejercicio cambiado · En pausa'
    default: return 'En pausa'
  }
}

function Playing({ session, command, device, notice, error, current }: Omit<Props, 'exit'> & { current: Current }) {
  const [volume, setVolume] = useState(false)
  const { mode, plan, blockIndex, sets } = session
  const { kind, running, exercise, set } = current
  const work = kind === 'work'
  const previous = plan.blocks[blockIndex - 1]
  const restSet = kind === 'rest' && previous?.kind === 'work' && set?.blockIndex === blockIndex - 1 ? set : null
  const next = plan.blocks[blockIndex + 1]
  const title = exercise ?? 'Descanso'
  const phase = kind === 'warmup' ? 'Calentamiento' : kind === 'cooldown' ? 'Vuelta a la calma'
    : kind === 'hold' ? 'Por tiempo' : kind === 'rest' && !restSet ? 'Recuperación'
    : `Serie ${sets.length} de ${plan.blocks.filter(block => block.kind === 'work').length}`
  const confirming = mode.type === 'confirm-change' || mode.type === 'confirm-end'
  const cancel = () => command({ type: 'cancel' })
  const status = pauseText(session)
  useEffect(() => {
    if (confirming) setVolume(false)
  }, [confirming])
  return (
    <>
      <div aria-live="polite" aria-atomic="true">
        <h1 tabIndex={-1}>{title}</h1>
        <div className="session-phase"><span>{phase}</span></div>
        {status && <p className="session-pause">{status}</p>}
      </div>
      {exercise && <Demonstration key={exercise + plan.coach} exercise={exercise} coach={plan.coach} demo={mode.type === 'demo'} />}
      {kind === 'rest' && (
        <div className="session-rest">
          {restSet && <RestCorrection key={restSet.blockIndex} set={restSet} command={command} />}
          {previous?.kind === 'hold' && <strong>{previous.exercise}</strong>}
          {next && 'exercise' in next && <p>A continuación · {next.exercise}</p>}
        </div>
      )}
      <Counter current={current} session={session} />
      <div className="session-controls" role="group" aria-label="Controles de sesión">
        <button type="button" className="icon" aria-label="Volumen" aria-haspopup="dialog" onClick={() => setVolume(true)}>
          <Volume2 aria-hidden />
        </button>
        <button type="button" className="primary" onClick={() => command({ type: running ? 'pause' : 'resume' })}>
          {running ? <Pause fill="currentColor" aria-hidden /> : <Play fill="currentColor" aria-hidden />}
          {running ? 'Pausar' : 'Reanudar'}
        </button>
        <Voice device={device} notice={notice} current={current} />
        {work && (
          <button type="button" className="icon" aria-label="Reiniciar serie" disabled={mode.type !== 'paused'}
            title="Pausa la serie para reiniciarla" onClick={() => command({ type: 'restart' })}>
            <RotateCcw aria-hidden />
          </button>
        )}
      </div>
      <div className="session-options">
        {work && (
          <>
            <button className="row" disabled={session.rate === 0.5} onClick={() => command({ type: 'slower' })}>
              Más despacio <span>Ritmo {session.rate * 100} %</span>
            </button>
            <button className="row" disabled={mode.type === 'demo'} onClick={() => command({ type: 'demo' })}>
              Repetir demostración
            </button>
            {exercise && alternativeFor(exercise, plan) && (
              <button className="row" onClick={() => command({ type: 'change' })}>Cambiar ejercicio</button>
            )}
            {skipSeries && <button className="row" onClick={() => command(skipSeries)}>Omitir serie</button>}
          </>
        )}
        {kind === 'rest' && (
          <button className="row" onClick={() => command({ type: 'extend-rest' })}>Descansar 15 s más</button>
        )}
        <button className="row" onClick={() => command({ type: 'discomfort' })}>Tengo una molestia</button>
        <button className="large secondary" onClick={() => command({ type: 'finish' })}>Terminar entrenamiento</button>
      </div>
      {volume && !confirming && <Volume device={device} close={() => setVolume(false)} />}
      {confirming && (
        <Modal title={mode.type === 'confirm-change' ? '¿Cambiar ejercicio?' : '¿Terminar el entrenamiento?'} close={cancel}>
          {mode.type === 'confirm-change'
            ? <p>Continúa con <strong>{mode.alternative}</strong> en esta serie. Se conservan las repeticiones anteriores.</p>
            : <p>Se guardará lo realizado hasta ahora y pasarás a la valoración.</p>}
          {error && <p role="alert">{error}</p>}
          <button className="large primary" onClick={() => command({ type: 'confirm' })}>Confirmar</button>
          <button className="large secondary" onClick={cancel}>Cancelar</button>
        </Modal>
      )}
    </>
  )
}

export function SessionPlayer({ session, command, exit, device, error, notice }: Props) {
  const root = useRef<HTMLElement>(null)
  const current = playback(session)
  const result = sessionSummary(session)
  const page = current ? 'playing' : session.mode.type
  useEffect(() => {
    const dialog = root.current?.closest('dialog')
    if (dialog) dialog.scrollTop = 0
    root.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [page])
  return (
    <section className="session-player" aria-label="Sesión guiada" ref={root} {...dialogEvents}>
      <div className="session-header">
        <Brand />
        <button type="button" className="session-exit" aria-label={page === 'finished' ? 'Cerrar resumen' : 'Guardar y salir'}
          onClick={exit}><X aria-hidden /></button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {current && <Playing current={current} session={session} command={command} device={device} error={error} notice={notice} />}
      {result && <Results summary={result} command={command} exit={exit} />}
    </section>
  )
}
