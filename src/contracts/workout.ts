import type { Feedback } from '../training/commands'

// Solo el resultado final del entrenamiento. El cronómetro, comandos y transcripciones
// permanecen en el teléfono. Se mantiene separada cada corrección de la cuenta guiada.
export interface WorkoutReport {
  profileId: string
  workoutId: string
  revision: number
  startedAtMs: number
  endedAtMs: number
  activeMs: number
  minutes: number
  location: string
  equipment: string[]
  focus?: import('../training/plan').Today['focus']
  blockIndex: number
  sets: { coached: number; corrected: number | null }[]
  feedback: Feedback
}
export interface StoredWorkout extends WorkoutReport {
  scheduledDate: string
  complete: boolean
  recordedReps: number
  coachedReps: number
}
export type WeeklyFeedback = Pick<StoredWorkout,
  'profileId' | 'workoutId' | 'revision' | 'endedAtMs' | 'scheduledDate' | 'complete'
> & { feedback: Pick<Feedback, 'shortOnTime' | 'difficulty'> }

export type WeeklyResult = WeeklyFeedback & Pick<StoredWorkout, 'activeMs' | 'recordedReps'>

export interface WorkoutReceipt {
  workoutId: string
  revision: number
  idempotencyKey: string
}
