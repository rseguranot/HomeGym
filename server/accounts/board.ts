import type { AccountCommand, AccountView } from '../../src/contracts/accounts'
import type { WorkoutReport } from '../../src/contracts/workout'
import {
  calculateMedals, familyBoard, plannedSessions, react,
  type Activity, type AgeEvidence, type Entry, type Reaction, type Scheduled, type Scope,
} from '../../src/progress'
import { completed, shift, start, validDate } from '../../src/progress/core'
import { Denied, type Tx } from '../port'
import { loadJournal } from './journal'
import { accountKey, familyDate, familyOf, type Account, type Family } from './model'
import { readWorkouts } from './workouts'

type BoardCommand = Extract<AccountCommand, { type: 'familyBoard' | 'support' }>
type State = {
  scheduled: Scheduled[]
  sessions: (Activity & { awardsOnly?: true })[]
  reactions: (Reaction & { recipient: string })[]
}

const boardKey = (id: string) => 'board:' + id
// Dos meses de calendario y hasta seis días de la semana en curso, para cinco integrantes.
const maxRows = 5 * (31 + 31 + 6)
const maxReactions = 160
const denied = () => new Denied('Necesitas una membresía activa en esta familia.')

async function authorize(tx: Tx, view: AccountView) {
  const id = view.snapshot?.profile.id
  if (view.status !== 'active' || !id || !view.family?.id) throw denied()
  const account = await tx.get<Account>(accountKey(id))
  if (!account || account.status !== 'active' || account.snapshot.profile.id !== id ||
      account.familyId !== view.family.id || account.role !== view.role ||
      account.snapshot.profile.email !== view.email) throw denied()
  const family = await familyOf(tx, account)
  const member = family.members.find(row => row.id === id && row.role === account.role)
  if (family.members.length > 5 || new Set(family.members.map(m => m.id)).size !== family.members.length ||
      !member || family.households.filter(row => row.id === member.householdId).length !== 1) throw denied()
  return { ...view, family, snapshot: account.snapshot }
}

function dateOf(ms: number) {
  if (!Number.isSafeInteger(ms) || !Number.isFinite(new Date(ms).getTime()))
    throw new Denied('Fecha de actividad inválida.', 400)
  const date = familyDate(ms)
  if (!validDate(date)) throw new Denied('Fecha de actividad inválida.', 400)
  return date
}

function oldest(today: string) {
  return start(shift(start(today, 'month'), -1), 'month')
}

async function load(tx: Tx, family: Family, today: string): Promise<State> {
  const state = await tx.get<State>(boardKey(family.id))
  if (!state) return { scheduled: [], sessions: [], reactions: [] }
  const ids = new Set(family.members.map(member => member.id))
  const from = oldest(today)
  const keep = (row: Scheduled | Reaction) =>
    row.familyId === family.id && ids.has(row.profileId) && row.date >= from
  return {
    scheduled: state.scheduled.filter(keep),
    sessions: state.sessions.filter(keep),
    reactions: state.reactions.filter(row => keep(row) && ids.has(row.recipient)),
  }
}

function replaceSchedule(state: State, own: Awaited<ReturnType<typeof authorize>>, today: string) {
  const { profile, active } = own.snapshot
  if (!active || active.profileId !== profile.id) throw denied()
  const previous = state.scheduled.filter(row =>
    row.profileId !== profile.id || start(row.date, 'week') !== active.monday)
  const from = oldest(today)
  // Reservar también la próxima semana. Un adelanto largo no desplaza el mes en evaluación.
  state.scheduled = [...previous, ...plannedSessions(own).filter(row => row.date >= from)]
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, maxRows + 5 * 7)
}

// El denominador incluye las semanas aceptadas aunque nadie haya entrenado.
export async function publishSchedule(tx: Tx, view: AccountView, now: number): Promise<void> {
  const own = await authorize(tx, view)
  const today = dateOf(now)
  const state = await load(tx, own.family, today)
  replaceSchedule(state, own, today)
  tx.put(boardKey(own.family.id), state)
}

// El integrador llama solo al insertar un cierre nuevo, en la misma transacción.
// El resto del historial personal puede pertenecer a otra membresía.
export async function publishWorkout(tx: Tx, view: AccountView, report: WorkoutReport, now: number): Promise<void> {
  const own = await authorize(tx, view)
  const { profile, active } = own.snapshot
  if (report.profileId !== profile.id || !active || active.profileId !== profile.id) throw denied()
  const record = (await readWorkouts(tx, profile.id)).find(row =>
    row.profileId === profile.id && row.workoutId === report.workoutId && row.revision === report.revision)
  if (!record) throw new Denied('Falta el cierre guardado de esta rutina.', 409)
  // Un desfase breve del teléfono no debe ocultar un cierre ya confirmado.
  // Para el tablón nunca adelantar la fecha respecto del servidor.
  if (!record.complete || record.endedAtMs > now + 30_000) return
  const today = dateOf(now)
  const date = dateOf(Math.min(record.endedAtMs, now))
  if (date < oldest(today)) return
  const scope = { familyId: own.family.id, profileId: profile.id }
  const state = await load(tx, own.family, today)
  if (state.sessions.some(row => row.profileId === profile.id && row.workoutId === record.workoutId)) return
  const current = start(record.scheduledDate, 'week') === active.monday
  // La agenda se purga al salir. El archivo personal por sí solo nunca autoriza
  // publicar en otra familia ni al regresar a una membresía anterior.
  if (!current && !state.scheduled.some(row =>
    row.profileId === profile.id && row.workoutId === record.workoutId && row.date === record.scheduledDate
  )) return
  const session = { ...scope, date, workoutId: record.workoutId, complete: true }
  if (current) {
    const day = active.days.find(day => day.date === record.scheduledDate)
    const workout = day?.workout ?? day?.pausedWorkout
    if (!workout || workout.id !== record.workoutId) throw denied()
    const [safe] = completed({ sessions: [{ ...session, title: workout.title }] }, scope, today)
    state.sessions.push({ ...session, activeMs: record.activeMs, title: safe.title })
    replaceSchedule(state, own, today)
  } else {
    // recordWorkout ya validó el archivo. Solo acreditar la medalla, sin
    // publicar título, minutos, valoración ni un destino para reacciones.
    state.sessions.push({ ...session, awardsOnly: true })
  }
  state.sessions = state.sessions.slice(-maxRows)
  tx.put(boardKey(own.family.id), state)
}

function projection(view: AccountView, state: State, today: string) {
  const goals = new Map<string, { familyId: string; profileId: string; monday: string; sessions: number }>()
  for (const { familyId, profileId, date } of state.scheduled) {
    const monday = start(date, 'week')
    const key = JSON.stringify([profileId, monday])
    const goal = goals.get(key) ?? { familyId, profileId, monday, sessions: 0 }
    goal.sessions++
    goals.set(key, goal)
  }
  const data = { ...state, goals: [...goals.values()] }
  // Recalcular también los cierres visibles anteriores aunque nadie haya abierto el tablón ese día.
  const dates = new Set([shift(start(today, 'week'), -1), shift(start(today, 'month'), -1), today])
  const medals = [...dates].flatMap(date => calculateMedals(view, data, date))
  return { ...data, sessions: data.sessions.filter(row => !row.awardsOnly), medals }
}

async function bodyProjection(tx: Tx, family: Family, today: string) {
  const evidence: AgeEvidence[] = []
  const entries: (Scope & Entry)[] = []
  for (const member of family.members) {
    if (family.households.filter(household => household.id === member.householdId).length !== 1) continue
    const account = await tx.get<Account>(accountKey(member.id))
    if (account?.status !== 'active' || account.familyId !== family.id || account.role !== member.role ||
        account.snapshot.profile.id !== member.id) continue
    const age = account.snapshot.answers.age
    if (age === undefined || !Number.isInteger(age) || age < 18 || age > 110) continue
    const scope = { familyId: family.id, profileId: member.id }
    const since = account.adultObservedOn
    if (!since || !validDate(since) || since > today) {
      evidence.push({ ...scope, age })
      continue
    }
    evidence.push({ ...scope, age, adultSince: since, ageObservedOn: since })
    const { records } = await loadJournal(tx, member.id)
    for (const { date, weight, adult } of records) {
      if (adult !== true || !weight || date < since || date > today) continue
      entries.push({ ...scope, kind: 'weight', date, value: weight.value, unit: weight.unit })
    }
  }
  return { evidence, entries }
}

export async function board(tx: Tx, view: AccountView, now: number, cmd: BoardCommand):
  Promise<ReturnType<typeof familyBoard>> {
  const own = await authorize(tx, view)
  const today = dateOf(now)
  const state = await load(tx, own.family, today)
  const { evidence, entries } = await bodyProjection(tx, own.family, today)
  const data = { ...projection(own, state, today), entries }
  const visible = familyBoard(own, data, today, evidence)
  if (cmd.type === 'familyBoard') return visible
  const target = visible.members.find(member =>
    [...member.sessions, ...member.medals].some(item => item.targetId === cmd.targetId))
  if (!target) throw new Denied('Elige un logro visible de tu familia.')
  let reaction: Reaction
  try {
    reaction = react(own, data, today, cmd.targetId, cmd.support)
  } catch {
    throw new Denied('Elige una reacción disponible.', 400)
  }
  if (visible.reactions.some(row => row.profileId === reaction.profileId &&
      row.targetId === reaction.targetId && row.support === reaction.support)) return visible
  const targets = new Set(visible.members.flatMap(member =>
    [...member.sessions, ...member.medals].map(item => item.targetId)))
  const current = state.reactions.filter(row => targets.has(row.targetId))
  state.reactions = [...current, { ...reaction, recipient: target.id }].slice(-maxReactions)
  tx.put(boardKey(own.family.id), state)
  return familyBoard(own, { ...data, reactions: state.reactions }, today, evidence)
}

export async function detachBoard(tx: Tx, family: Family, profileId: string): Promise<void> {
  const key = boardKey(family.id)
  const state = await tx.get<State>(key)
  if (!state) return
  state.sessions = state.sessions.filter(row => row.profileId !== profileId)
  state.scheduled = state.scheduled.filter(row => row.profileId !== profileId)
  state.reactions = state.reactions.filter(row => row.profileId !== profileId && row.recipient !== profileId)
  if (!state.sessions.length && !state.scheduled.length) tx.remove(key)
  else tx.put(key, state)
}
