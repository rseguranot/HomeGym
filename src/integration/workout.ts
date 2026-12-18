import type { Snapshot } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import { trainingFinished } from './sync'
import {
  openTrainingAudio,
  playback,
  trainingStore,
  voiceCommand,
  type AudioOptions,
  type Command,
  type Session,
  type SessionEvent,
  type Today,
  type SessionPlan,
  type Transition,
  type Volumes,
} from '../training'
import { prepareWorkout, prepareAccountWorkout } from './prepare'

type Music = {
  volume: number
  play(phase: 'work' | 'rest' | 'cooldown', rate: 1 | 0.75 | 0.5): void
  stop(): void
}
type Options = {
  snapshot: Snapshot
  profileId: string
  date: string
  deviceId: string
  today?: Today
  music?: Music
  voiceURI?: AudioOptions['voiceURI']
  render: (session: Session) => void
  onError: (error: unknown) => void
  onFailure?: () => void
  // El reloj de ensayo permite avanzar sin esperas ni sonidos durante las pruebas.
  clock?: () => number
  manual?: boolean
  checkCalendar?: () => Promise<void>
}

/** Abrir tras la acción explícita de empezar. Cada operación queda persistida antes de anunciarla. */
export async function openWorkout(options: Options) {
  const { snapshot, profileId, date, today } = options
  const plan = prepareWorkout(snapshot, profileId, date, today)
  return openExclusive(options, plan)
}

export async function openAccountWorkout(
  view: AccountView,
  options: Omit<Options, 'snapshot' | 'profileId'>,
) {
  const plan = prepareAccountWorkout(view, options.date, options.today)
  return openExclusive({ ...options, profileId: view.snapshot!.profile.id }, plan)
}

type Runtime = Omit<Options, 'snapshot'>
let inUse = false
// Un solo reloj y una sola voz por dispositivo y origen. En navegadores sin Web Locks
// se conserva la protección frente a un doble toque dentro de la misma pestaña.
function openExclusive(options: Runtime, plan: SessionPlan) {
  return new Promise<Awaited<ReturnType<typeof createController>>>((resolve, reject) => {
    let unlock: () => void
    const done = new Promise<void>((release) => {
      unlock = release
    })
    const acquire = async (available: boolean) => {
      if (!available || inUse) throw new Error('Ya hay un entrenamiento abierto en este navegador.')
      inUse = true
      try {
        resolve(await createController(options, plan, () => unlock()))
        await done
      } finally {
        inUse = false
      }
    }
    const task = navigator.locks
      ? navigator.locks.request('homegym-workout', { ifAvailable: true }, (lock) =>
          acquire(Boolean(lock)),
        )
      : acquire(true)
    void task.catch(reject)
  })
}
async function createController(options: Runtime, plan: SessionPlan, release: () => void) {
  await options.checkCalendar?.()
  const { profileId, deviceId, music, voiceURI, render, onError } = options
  const epoch = Date.now() - performance.now()
  const clock = options.clock ?? (() => Math.round(epoch + performance.now()))
  const audio = await openTrainingAudio(profileId, deviceId, { music, voiceURI })
  const at = clock()
  let session =
    (await trainingStore.restore(profileId, plan.workoutId, at)) ??
    (await trainingStore.start(profileId, plan, at))
  // Si se atrasó el reloj del sistema, conservar el tiempo transcurrido desde la reapertura.
  const offset = Math.max(0, session.atMs - at)
  const now = () => clock() + offset
  let generation = 0
  let failed = false
  let queue = Promise.resolve()
  let closed = false
  let blocked = document.hidden
  let timer: ReturnType<typeof setTimeout> | undefined
  let closing: Promise<Session> | undefined

  function silence() {
    clearTimeout(timer)
    audio.stop()
    music?.stop()
  }
  function commit(change: Transition) {
    const finished = session.mode.type !== 'finished' && change.session.mode.type === 'finished'
    session = change.session
    if (finished) window.dispatchEvent(new Event(trainingFinished))
    clearTimeout(timer)
    if (closed) return session
    const current = playback(session)
    if (!blocked && current?.running) {
        const phase = current.kind === 'warmup' ? 'rest' : current.kind === 'hold' ? 'work' : current.kind
      music?.play(phase, current.rate)
      audio.guide(change)
      // La animación puede interpolar con playback. IndexedDB guarda el último punto cada 250 ms.
      if (!options.manual)
        timer = setTimeout(
          () => {
            void tick().catch(onError)
          },
          Math.min(250, current.remainingMs),
        )
    } else silence()
    render(session)
    return session
  }

  function dispatch(event: SessionEvent) {
    clearTimeout(timer)
    const issued = generation
    const operation = queue.then(async () => {
      if (failed) throw new Error('Vuelve a abrir el entrenamiento.')
      const result = await trainingStore.step(profileId, plan.workoutId, event)
      // Una pausa posterior invalida la salida de voz y pantalla de los eventos anteriores,
      // aunque su posición deba conservarse en la transacción de IndexedDB.
      if (issued !== generation) return result.session
      return commit(result)
    })
    queue = operation.then(
      () => {},
      () => {
        if (failed) return
        failed = true
        blocked = true
        silence()
        if (!closed) options.onFailure?.()
      },
    )
    return operation
  }
  function tick() {
    if (closed || blocked) return Promise.resolve(session)
    return dispatch({ type: 'tick', atMs: now() })
  }
  function command(
    action: Command,
    id: string = crypto.getRandomValues(new Uint32Array(4)).join('-'),
    source: 'touch' | 'voice' = 'touch',
  ) {
    if (closed || document.hidden || blocked)
      return Promise.reject(new Error('Vuelve a abrir el entrenamiento.'))
    if (action.type === 'pause' || action.type === 'discomfort') {
      generation++
      silence()
    }
    return dispatch({ type: 'command', command: action, atMs: now(), source, id })
  }
  function transcript(text: string, id: string) {
    const action = voiceCommand(text)
    if (!action) return Promise.resolve(null)
    return command(action, id, 'voice')
  }
  function visibility() {
    if (closed || failed) return
    if (!document.hidden) {
      blocked = false
      return
    }
    suspend()
  }
  function suspend() {
    if (closed || blocked) return
    generation++
    blocked = true
    silence()
    void dispatch({ type: 'close', atMs: now() }).catch(onError)
  }
  function close() {
    if (closing) return closing
    closed = true
    silence()
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', suspend)
    window.removeEventListener('pageshow', visibility)
    closing = dispatch({ type: 'close', atMs: now() }).finally(release)
    return closing
  }
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pagehide', suspend)
  window.addEventListener('pageshow', visibility)
  try {
    if (blocked) await dispatch({ type: 'close', atMs: now() })
    else commit({ session, counts: [] })
  } catch (error) {
    await close().catch(onError)
    throw error
  }
  return {
    command,
    transcript,
    close,
    tick,
    get suspended() {
      return closed || blocked || failed || document.hidden
    },
    get session() {
      return session
    },
    get volumes() {
      return audio.volumes
    },
    setVolumes(next: Volumes) {
      if (closed) throw new Error('La sesión está cerrada.')
      return audio.setVolumes(next)
    },
  }
}
