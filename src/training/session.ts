import type { Coach } from '../contracts'
import type { Command, Feedback, SessionEvent } from './commands'
import { repMs, sessionAlternative, type SessionPlan } from './plan'

export type Mode =
  | { readonly type: 'running' | 'demo' }
  | { readonly type: 'confirm-end' }
  | { readonly type: 'paused'; readonly reason: 'manual' | 'discomfort' | 'closed' | 'cancelled' | 'changed' }
  | { readonly type: 'confirm-change'; readonly alternative: string }
  | { readonly type: 'closing'; readonly endedAtMs: number }
  | { readonly type: 'finished'; readonly endedAtMs: number; readonly feedback: Feedback }

export interface SetRecord {
  readonly blockIndex: number
  readonly target: number
  readonly coached: number
  readonly corrected: number | null
  // Un cambio confirmado empieza en la próxima repetición y conserva las anteriores.
  readonly movements: readonly { readonly exercise: string; readonly fromRep: number }[]
}

export interface Session {
  readonly version: 1
  readonly profileId: string
  readonly plan: SessionPlan
  readonly revision: number
  readonly commandIds: readonly string[]
  readonly mode: Mode
  readonly startedAtMs: number
  readonly atMs: number
  readonly activeMs: number // incluye descansos, excluye pausas y demostraciones
  readonly blockIndex: number
  readonly positionMs: number // posición en el bloque a velocidad normal
  readonly rate: 1 | 0.75 | 0.5
  readonly extraRestMs: number
  readonly sets: readonly SetRecord[]
}

export interface Count {
  readonly coach: Coach
  readonly atMs: number
  readonly blockIndex: number
  readonly exercise: string
  readonly rep: number
}

export interface Transition {
  readonly session: Session
  readonly counts: readonly Count[] // solo los cruces nuevos, fuera del estado persistido
}

function checkTime(atMs: number) {
  if (!Number.isSafeInteger(atMs) || atMs < 0) throw new Error('Se requiere el tiempo en milisegundos.')
}

function enter(session: Session, blockIndex: number): Session {
  const next = { ...session, blockIndex, positionMs: 0, extraRestMs: 0 }
  const block = session.plan.blocks[blockIndex]
  if (!block) return { ...next, mode: { type: 'closing', endedAtMs: session.atMs } }
  if (block.kind !== 'work') return next
  const set: SetRecord = {
    blockIndex, target: block.target, coached: 0, corrected: null,
    movements: [{ exercise: block.exercise, fromRep: 1 }],
  }
  return { ...next, sets: [...session.sets, set] }
}

/** Usar un mismo reloj explícito en inicio, eventos y recuperación. */
export function startSession(profileId: string, plan: SessionPlan, atMs: number): Session {
  checkTime(atMs)
  if (!profileId.trim() || !plan.blocks.length) throw new Error('Falta el perfil o la rutina.')
  return enter({
    version: 1, profileId, plan, revision: 0, commandIds: [], mode: { type: 'running' },
    startedAtMs: atMs, atMs, activeMs: 0, blockIndex: 0, positionMs: 0,
    rate: 1, extraRestMs: 0, sets: [],
  }, 0)
}

function currentExercise(set: SetRecord) {
  return set.movements.at(-1)!.exercise
}

// Una serie solo pertenece a su bloque de repeticiones y al descanso inmediato.
// Una plancha intermedia nunca hereda la última serie del historial.
function currentSet({ plan, blockIndex, sets }: Session) {
  const kind = plan.blocks[blockIndex].kind
  const set = sets.at(-1)
  if (kind === 'work' && set?.blockIndex === blockIndex) return set
  if (kind === 'rest' && set?.blockIndex === blockIndex - 1) return set
  return null
}

function replaceSet(session: Session, set: SetRecord): Session {
  return { ...session, sets: [...session.sets.slice(0, -1), set] }
}

/** Proyección común para el contador y el movimiento. La demo usa un reproductor independiente. */
export function playback(session: Session) {
  const block = session.plan.blocks[session.blockIndex]
  if (!block || session.mode.type === 'closing' || session.mode.type === 'finished') return null
  const set = currentSet(session)
  const rate = block.kind === 'work' ? session.rate : 1
  return {
    kind: block.kind, rate, running: session.mode.type === 'running',
    remainingMs: Math.ceil((block.durationMs + session.extraRestMs - session.positionMs) / rate),
    exercise: block.kind === 'work' ? currentExercise(set!) : block.kind === 'rest' ? null : block.exercise,
    set,
    repProgress: block.kind === 'work' ? (session.positionMs % repMs) / repMs : null,
    repDurationMs: block.kind === 'work' ? repMs / rate : null,
  }
}

// Derivar cada cruce del reloj, incluso si un evento atraviesa varias series.
// Las tres velocidades se representan exactamente en cuartos de milisegundo.
function advance(session: Session, atMs: number, counts: Count[]): Session {
  let state = session
  while (state.mode.type === 'running' && state.atMs < atMs) {
    const view = playback(state)!
    const elapsed = Math.min(atMs - state.atMs, view.remainingMs)
    const positionMs = state.positionMs + elapsed * view.rate
    let next: Session = { ...state, atMs: state.atMs + elapsed, activeMs: state.activeMs + elapsed, positionMs }
    if (view.kind === 'work') {
      const set = view.set!
      const coached = Math.floor(positionMs / repMs)
      for (let rep = set.coached + 1; rep <= coached; rep++) {
        counts.push({
          coach: state.plan.coach, exercise: currentExercise(set), blockIndex: state.blockIndex,
          rep, atMs: state.atMs + Math.ceil((rep * repMs - state.positionMs) / view.rate),
        })
      }
      if (coached !== set.coached) next = replaceSet(next, { ...set, coached })
    }
    state = elapsed === view.remainingMs ? enter(next, state.blockIndex + 1) : next
  }
  return state
}

function pauseOnClose(state: Session): Session {
  if (state.mode.type === 'paused' || state.mode.type === 'closing' || state.mode.type === 'finished') return state
  return { ...state, mode: { type: 'paused', reason: 'closed' } }
}

/** Reabrir siempre por esta vía, incluso si el sistema mató la app sin emitir close. */
export function restoreSession(saved: Session, atMs: number): Session {
  checkTime(atMs)
  if (saved.version !== 1) throw new Error('Versión de sesión incompatible.')
  const paused = pauseOnClose(saved)
  if (paused.mode.type !== 'paused' || (paused === saved && atMs <= saved.atMs)) return saved
  return { ...paused, atMs: Math.max(atMs, saved.atMs), revision: saved.revision + 1 }
}

function command(state: Session, action: Command, atMs: number): Session {
  const { mode, plan, blockIndex } = state
  if (mode.type === 'finished') return state
  if (mode.type === 'closing') {
    if (action.type !== 'feedback' || typeof action.feedback?.feeling !== 'string') return state
    const feeling = action.feedback.feeling.trim()
    if (feeling.length < 1 || feeling.length > 320 ||
        !['Fácil', 'Adecuada', 'Muy difícil'].includes(action.feedback.difficulty)) return state
    return { ...state, mode: { ...mode, type: 'finished', feedback: { ...action.feedback, feeling } } }
  }
  if (action.type === 'pause' || action.type === 'discomfort') {
    return { ...state, mode: { type: 'paused', reason: action.type === 'pause' ? 'manual' : 'discomfort' } }
  }
  const block = plan.blocks[blockIndex]
  const set = currentSet(state)
  if (mode.type === 'confirm-change' || mode.type === 'confirm-end') {
    if (action.type === 'cancel') return { ...state, mode: { type: 'paused', reason: 'cancelled' } }
    if (action.type !== 'confirm') return state
    if (mode.type === 'confirm-end') return { ...state, mode: { type: 'closing', endedAtMs: atMs } }
    if (block.kind !== 'work' || !set) return { ...state, mode: { type: 'paused', reason: 'cancelled' } }
    const previous = set.movements.filter(item => item.fromRep <= set.coached)
    const movements = [...previous, { exercise: mode.alternative, fromRep: set.coached + 1 }]
    return {
      ...replaceSet(state, { ...set, movements }), positionMs: set.coached * repMs,
      mode: { type: 'paused', reason: 'changed' },
    }
  }
  switch (action.type) {
    case 'finish':
      return { ...state, mode: { type: 'confirm-end' } }
    case 'resume':
      if (mode.type !== 'running') return { ...state, mode: { type: 'running' } }
      break
    case 'restart':
      if (block.kind === 'work' && set && mode.type === 'paused') {
        const movements = [{ exercise: currentExercise(set), fromRep: 1 }]
        return {
          ...replaceSet(state, { ...set, movements, coached: 0 }), positionMs: 0, mode: { type: 'running' },
        }
      }
      break
    case 'slower':
      if (block.kind === 'work' && state.rate > 0.5) return { ...state, rate: state.rate === 1 ? 0.75 : 0.5 }
      break
    case 'demo':
      if (block.kind === 'work' || block.kind === 'hold') return { ...state, mode: { type: 'demo' } }
      break
    case 'change':
      if (block.kind === 'work' || block.kind === 'hold') {
        const alternative = set && sessionAlternative(currentExercise(set), plan)
        if (alternative) return { ...state, mode: { type: 'confirm-change', alternative } }
        if (mode.type !== 'paused') return { ...state, mode: { type: 'paused', reason: 'manual' } }
      }
      break
    case 'correct':
      if (block.kind === 'rest' && set && Number.isSafeInteger(action.reps) && action.reps >= 0 && action.reps <= 999) {
        return replaceSet(state, { ...set, corrected: action.reps })
      }
      break
    case 'extend-rest':
      if (block.kind === 'rest') return { ...state, extraRestMs: state.extraRestMs + 15_000 }
  }
  return state
}

/** Procesar eventos de una sesión en orden y persistir el nuevo estado en cada transición. */
export function stepSession(state: Session, event: SessionEvent): Transition {
  const { atMs } = event
  checkTime(atMs)
  const counts: Count[] = []
  if (state.mode.type === 'finished' || atMs < state.atMs) return { session: state, counts }
  if (event.type === 'command' && (!event.id.trim() || state.commandIds.includes(event.id))) {
    return { session: state, counts }
  }
  let session = advance(state, atMs, counts)
  if (event.type === 'close') session = pauseOnClose(session)
  if (event.type === 'command') {
    const next = command(session, event.command, atMs)
    // Una confirmación recibida fuera de contexto tampoco debe servir para
    // aceptar una propuesta posterior cuando el transporte reintente la orden.
    session = { ...next, atMs, commandIds: [...state.commandIds, event.id] }
  }
  if (session !== state) session = { ...session, revision: state.revision + 1 }
  return { session, counts }
}
