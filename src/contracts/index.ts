// Frontera compartida entre la interfaz y los adaptadores de la demostración.
export type ISODate = string // YYYY-MM-DD en la zona local del dispositivo
export type Page = 'Inicio' | 'Entrenamiento' | 'Alimentación' | 'Progreso' | 'Familia'
export type Coach = 'Leo' | 'Sofía'
export const durations: readonly number[] = Object.freeze([10, 15, 20, 30, 45, 60])

export function shorterDuration(minutes: number): number | undefined {
  const index = durations.indexOf(minutes)
  return index > 0 ? durations[index - 1] : undefined
}
export interface Profile { id: string; name: string; email: string }
export interface Answers {
  age: number
  gender: 'Masculino' | 'Femenino'
  goal: string
  level: string
  days: number[] // 0 lunes ... 6 domingo
  time: string // HH:mm
  minutes: number
  location: string
  equipment: string[]
  limitations: string[]
  diet: string
  allergies: string[]
  motivation: string
  focusAreas?: string[]
  abilities?: string[]
  nextGoal?: string
  homeObjects?: string[]
  extraMotivation?: string[]
  dislikedFoods?: string[]
  weightKg?: number
  heightCm?: number
}
export interface Workout { gentle?: true; id: string; title: string; time: string; minutes: number; exercises: string[] }
export interface Meal { id: string; slot: string; title: string; ingredients: string[] }
export interface Day { date: ISODate; workout?: Workout; pausedWorkout?: Workout; meals: Meal[] }
export interface Plan { profileId: string; monday: ISODate; revision: number; days: Day[]; reason: string }
export interface TrainingBreak { from: ISODate; through: ISODate }
export interface Snapshot {
  trainingBreaks?: TrainingBreak[]
  profile: Profile
  answers: Partial<Answers>
  step: number
  revision: number
  draft?: Plan
  active?: Plan
}
export type Action =
  | { type: 'save'; answers: Partial<Answers>; step: number; clearMeasurement?: 'weightKg' | 'heightCm' }
  | { type: 'generate'; answers: Answers }
  | { type: 'reschedule'; workoutId: string; time: string }
  | { type: 'replace'; mealId: string; title: string }
  | { type: 'trainingBreak'; from: ISODate; through: ISODate; paused: boolean }
  | { type: 'accept' }
export interface Planner {
  profiles: Profile[]
  open(profileId: string, email: string): Promise<Snapshot>
  restore(): Promise<Snapshot | null>
  logout(): Promise<void>
  apply(snapshot: Snapshot, action: Action): Promise<Snapshot>
  alternatives(snapshot: Snapshot, meal: Meal): Meal[]
}
export const weekdays = ['Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo']
export const choices = {
  goal: ['Ganar fuerza','Mejorar resistencia','Ganar músculo','Bajar de peso'],
  level: ['Principiante','Intermedio','Avanzado'],
  location: ['Casa','Gimnasio'],
  equipment: ['Sin equipo','Mancuernas','Bandas','Máquinas'],
  limitations: ['Sin restricciones','Sin saltos','Sin ejercicios de piso'],
  diet: ['Variada','Vegetariana','Vegana'],
  allergies: ['Ninguna','Huevo','Leche','Nueces','Gluten'],
  focusAreas: ['Abdomen','Cintura','Pecho','Brazos','Piernas','Espalda','Glúteos'],
  abilities: ['Mejorar resistencia','Cargar objetos','Mejorar movilidad'],
  nextGoal: ['Ganar fuerza','Definición muscular','Mantener el progreso','Mejorar resistencia'],
  homeObjects: ['Silla estable','Botellas de agua','Mochila','Toalla','Pelota','Cuerda para saltar'],
  motivation: ['Rétame','Dame ánimo','Explícame por qué'],
} as const
