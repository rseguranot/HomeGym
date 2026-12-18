import type { Today } from '../training'

// En el laboratorio solo se presupuestan consultas completas de 100 microdólares.
export const labBudgetStep = 100

export interface LabBalance {
  limit: number
  spent: number
  held: number
  available: number
  threshold: 80 | 100 | null
}

export interface LabBudget {
  period: string
  global: LabBalance
  family: LabBalance
}

export type LabBudgetFamily = { id: string; name: string; balance: LabBalance }

/** Operaciones del laboratorio de texto. El servidor resuelve la identidad y el costo. */
export type CoachCommand =
  | { type: 'status' }
  | { type: 'budgetStatus'; familyId?: string }
  | {
      type: 'setBudget'
      familyId?: string
      period: string
      global: number
      family: number
      expectedGlobal: number
      expectedFamily: number
    }
  | { type: 'ask'; id: string; text: string }
  | { type: 'previewRoutine'; text: string; date: string; revision: number }
  | { type: 'remember'; revision: number; text: string; scope: 'today' | 'profile' }
  | { type: 'edit'; revision: number; id: number; text: string }
  | { type: 'forget'; revision: number; id: number }

export interface CoachResult {
  memory: {
    revision: number
    entries: { id: number; text: string; scope: 'today' | 'profile' }[]
  }
  available: boolean
  /** Solo para la cuenta propietaria. Sin avisos internos. */
  budget?: LabBudget
  budgetFamilyId?: string
  budgetFamilies?: LabBudgetFamily[]
  reply?: string
  /** Vista previa vinculada a la revisión de la cuenta y su calendario. */
  routine?: { date: string; workoutId: string; revision: number; options: Today }
  repeated?: boolean
}
