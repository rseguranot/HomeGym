import type { ISODate, Workout } from '../contracts'

export type WeightUnit = 'kg' | 'lb'
export type Period = 'week' | 'month' | 'year'
export type BodyPart = 'waist' | 'abdomen' | 'chest' | 'arms' | 'legs'
export type Scope = Readonly<{ familyId: string; profileId: string }>

export type Entry =
  | { readonly kind: 'weight'; readonly date: ISODate; readonly value: number; readonly unit: WeightUnit }
  | { readonly kind: 'measurement'; readonly date: ISODate; readonly part: BodyPart; readonly cm: number }
  | { readonly kind: 'photo'; readonly date: ISODate; readonly photoId: string }

// Desde cuentas en el servidor. adultSince es el primer día en que se puede
// acreditar la mayoría de edad. No calcularlo restando años a la fecha actual.
export type AgeEvidence = Scope & Readonly<{ age: number; adultSince?: ISODate; ageObservedOn?: ISODate }>

// Una fila por Workout del plan aceptado, con la última fecha confirmada.
export type Scheduled = Scope & Readonly<{ date: ISODate; workoutId: Workout['id'] }>
// Fecha local real de finalización. De E3 se toma activeMs, no la duración prevista.
export type Activity = Scheduled & Readonly<{ complete: boolean; activeMs?: number; title?: string }>
export type ActivityGoal = Scope & Readonly<{ monday: ISODate; sessions?: number; minutes?: number }>
export type TrainingData = Readonly<{
  scheduled?: readonly Scheduled[]
  sessions?: readonly Activity[]
  goals?: readonly ActivityGoal[]
}>

export type MedalCategory = 'activity' | 'consistency' | 'improvement' | 'goals' | 'personOfMonth'
export type Medal = Scope & Readonly<{ date: ISODate; category: MedalCategory }>
export type Support = '👏' | '💪' | '❤️' | '¡Buen trabajo!' | '¡Vamos, tú puedes!'
export type Reaction = Scope & Readonly<{ date: ISODate; targetId: string; support: Support }>

// Solo para el adaptador de confianza. Al cliente se entrega la proyección correspondiente.
export type ProgressData = TrainingData & Readonly<{
  entries?: readonly (Scope & Entry)[]
  medals?: readonly Medal[]
  reactions?: readonly Reaction[]
}>
