import { choices, type Answers, type Coach, type Workout } from '../contracts'

const focusTitles = {
  piernas: 'Enfoque en piernas',
  abdomen: 'Enfoque en abdomen',
  superior: 'Enfoque en tren superior',
}
type Focus = keyof typeof focusTitles

export const chairExercise = 'Sentarse y levantarse de una silla'

export function hasStableChair(profile: Pick<Partial<Answers>, 'location' | 'homeObjects'>) {
  return profile.location === 'Casa' && profile.homeObjects?.includes('Silla estable') === true
}

export type TrainingProfile = Pick<Answers, 'gender' | 'goal' | 'equipment' | 'location' | 'limitations' | 'homeObjects'> & {
  level?: string
}
export interface Today {
  readonly focus?: Focus
  readonly minutes?: number
  readonly location?: string
  readonly equipment?: readonly string[]
}

export type Block =
  | { readonly kind: 'warmup' | 'cooldown'; readonly exercise: string; readonly durationMs: number }
  | { readonly kind: 'hold'; readonly exercise: string; readonly durationMs: number }
  | { readonly kind: 'work'; readonly exercise: string; readonly originalExercise: string
      readonly target: number; readonly durationMs: number }
  | { readonly kind: 'rest'; readonly durationMs: number }

interface Conditions {
  readonly location: string
  readonly equipment: readonly string[]
  readonly limitations: readonly string[]
}

export interface SessionPlan extends Conditions {
  readonly workoutId: string
  readonly focus?: Focus
  readonly chairAlternative?: true
  readonly title: string
  readonly time: string
  readonly goal: string
  readonly coach: Coach
  readonly originalMinutes: number
  readonly minutes: number
  readonly durationMs: number
  readonly blocks: readonly Block[]
}

// Valores de simulación para probar el reloj y el reproductor de E3.
export const repMs = 3_000
const minuteMs = 60_000

// Workout de E1 identifica los movimientos por nombre. No inferir compatibilidad
// de nombres desconocidos ni introducir movimientos fuera del catálogo local.
interface Movement {
  name: string
  group: 'piernas' | 'superior' | 'ritmo' | 'abdomen' | 'plancha'
  equipment?: string
  floor?: boolean
  jumps?: boolean
  minLevel?: 1 | 2 | 3 // Principiante, Intermedio, Avanzado
}

const movements: readonly Movement[] = [
  { name: 'Media sentadilla', group: 'piernas' },
  { name: 'Bisagra de cadera', group: 'piernas' },
  { name: 'Elevación de talones', group: 'piernas' },
  { name: 'Puente de glúteos en el piso', group: 'piernas', floor: true },
  { name: 'Prensa de piernas en máquina', group: 'piernas', equipment: 'Máquinas' },
  { name: 'Flexión en la pared', group: 'superior' },
  { name: 'Remo con mancuernas', group: 'superior', equipment: 'Mancuernas' },
  { name: 'Curl de bíceps de pie con mancuernas', group: 'superior', equipment: 'Mancuernas' },
  { name: 'Remo con banda elástica', group: 'superior', equipment: 'Bandas' },
  { name: 'Remo en máquina', group: 'superior', equipment: 'Máquinas' },
  { name: 'Movilidad de hombros', group: 'superior' },
  { name: 'Pasos laterales', group: 'ritmo' },
  { name: 'Elevación alterna de rodillas', group: 'ritmo' },
  { name: 'Pasos laterales con banda elástica', group: 'ritmo', equipment: 'Bandas' },
  { name: 'Saltos laterales', group: 'ritmo', jumps: true },
  { name: 'Marcha en el sitio', group: 'ritmo' },
  { name: 'Abdominal corto', group: 'abdomen', floor: true, minLevel: 1 },
  { name: 'Bicicleta abdominal', group: 'abdomen', floor: true, minLevel: 2 },
  { name: 'Escalador de montaña', group: 'abdomen', floor: true, jumps: true, minLevel: 3 },
  { name: 'Elevación de piernas', group: 'abdomen', floor: true, minLevel: 3 },
  { name: 'Giro ruso sin peso', group: 'abdomen', floor: true, minLevel: 3 },
  { name: 'Plancha de rodillas', group: 'plancha', floor: true },
  { name: 'Plancha frontal', group: 'plancha', floor: true, minLevel: 2 },
]

function movement(name: string) {
  return movements.find(item => item.name === name)
}

function compatible(item: Movement, today: Conditions) {
  return (!item.equipment || today.equipment.includes(item.equipment)) &&
    (!item.floor || !today.limitations.includes('Sin ejercicios de piso')) &&
    (!item.jumps || !today.limitations.includes('Sin saltos'))
}

function focusedExercises(focus: Focus, today: Conditions, level = 'Principiante') {
  const rank = choices.level.findIndex(value => value === level) + 1
  if (typeof focus !== 'string' || !Object.hasOwn(focusTitles, focus) || !rank) {
    throw new Error('Revisa la zona y el nivel de entrenamiento.')
  }
  const selected = movements.filter(item =>
    (item.group === focus || (focus === 'abdomen' && item.group === 'plancha')) &&
    (item.minLevel ?? 1) <= rank && compatible(item, today))
  if (!selected.length) throw new Error('Esta zona no tiene ejercicios compatibles con tus limitaciones.')
  const warmup = focus === 'superior' ? 'Movilidad de hombros' : 'Marcha en el sitio'
  return [warmup, ...selected.map(item => item.name), 'Vuelta a la calma']
}

export function alternativeFor(name: string, today: Conditions, avoid: readonly string[] = []) {
  const current = movement(name)
  if (!current || current.group === 'plancha') return undefined
  const options = movements.filter(item => item.group === current.group && item.name !== name &&
    (item.minLevel ?? 1) <= (current.minLevel ?? 1) && (!item.floor || current.floor) && compatible(item, today))
  const next = options.find(item => !avoid.includes(item.name)) ?? options[0]
  return next?.name
}

export function sessionAlternative(name: string, plan: SessionPlan) {
  if (name === 'Media sentadilla' && plan.chairAlternative) return chairExercise
  if (name === chairExercise) return 'Media sentadilla'
  return alternativeFor(name, plan)
}

function conditions(profile: TrainingProfile, today: Today): Conditions {
  const location = today.location ?? profile.location
  const selected = today.equipment ?? profile.equipment
  const equipment = selected.filter(item => item !== 'Máquinas' || location === 'Gimnasio')
  const limitations = [...profile.limitations]
  if (!choices.location.some(item => item === location) ||
      selected.some(value => !choices.equipment.some(item => item === value)) ||
      (selected.includes('Sin equipo') && selected.length > 1) ||
      limitations.some(value => !choices.limitations.some(item => item === value))) {
    throw new Error('Revisa el lugar, el equipo y las limitaciones.')
  }
  return { location, equipment: equipment.length ? equipment : ['Sin equipo'], limitations }
}

/** Genera solo la sesión de este Workout. No modifica el plan ni el perfil. */
export function planSession(workout: Workout, profile: TrainingProfile, today: Today = {}): SessionPlan {
  const minutes = today.minutes ?? workout.minutes
  if (!workout.id.trim() || !Number.isInteger(workout.minutes) || workout.minutes > 60 ||
      !Number.isInteger(minutes) || minutes < 1 || minutes > workout.minutes) {
    throw new Error('Revisa la sesión y los minutos disponibles hoy.')
  }
  const context = conditions(profile, today)
  const { focus } = today
  const circuit = focus === undefined ? [...workout.exercises] : focusedExercises(focus, context, profile.level)
  const warmup = ['Marcha en el sitio', 'Movilidad de hombros'].includes(circuit[0]) && circuit.shift()
  const cooldown = circuit.at(-1) === 'Vuelta a la calma' && circuit.pop()
  if (!circuit.length) throw new Error('La rutina necesita al menos un ejercicio.')
  // Cada ronda incluye su descanso. Si queda menos de un minuto, usar repeticiones enteras.
  const edgeMs = minutes === 1 ? 15_000 : 30_000
  const budget = minutes * minuteMs - (warmup ? edgeMs : 0) - (cooldown ? edgeMs : 0)
  const roundMs = Math.min(minuteMs, budget)
  const target = Math.floor((workout.gentle ? 8 : 10) * roundMs / minuteMs)
  const workMs = target * repMs
  const pauseMs = roundMs - workMs
  const adapted: Block[] = []
  const avoid = [...circuit]
  for (const originalExercise of circuit) {
    const item = movement(originalExercise)
    if (!item) throw new Error('El ejercicio no está disponible en el catálogo de entrenamiento.')
    const exercise = compatible(item, context) ? originalExercise : alternativeFor(originalExercise, context, avoid)
    if (!exercise) continue
    avoid.push(exercise)
    adapted.push(item.group === 'plancha'
      ? { kind: 'hold', exercise, durationMs: workMs }
      : { kind: 'work', exercise, originalExercise, target, durationMs: workMs })
  }
  if (!adapted.length) throw new Error('La rutina no tiene ejercicios compatibles con tus limitaciones.')

  const blocks: Block[] = []
  if (warmup) blocks.push({ kind: 'warmup', exercise: warmup, durationMs: edgeMs })
  const count = Math.floor(budget / roundMs)
  for (let i = 0; i < count; i++) {
    blocks.push(adapted[i % adapted.length], { kind: 'rest', durationMs: pauseMs })
  }
  if (cooldown) blocks.push({ kind: 'cooldown', exercise: cooldown, durationMs: edgeMs })
  return {
    ...context, workoutId: workout.id, time: workout.time,
    ...(focus === undefined && hasStableChair({ location: context.location, homeObjects: profile.homeObjects })
      ? { chairAlternative: true as const } : {}),
    ...(focus === undefined ? { title: workout.title } : { focus, title: focusTitles[focus] }),
    goal: profile.goal, coach: profile.gender === 'Femenino' ? 'Sofía' : 'Leo',
    originalMinutes: workout.minutes, minutes, blocks,
    durationMs: blocks.reduce((total, block) => total + block.durationMs, 0),
  }
}
