/** Operaciones del laboratorio de texto. El servidor resuelve la identidad y el costo. */
export type CoachCommand =
  | { type: 'status' }
  | { type: 'ask'; id: string; text: string }
  | { type: 'remember'; revision: number; text: string; scope: 'today' | 'profile' }
  | { type: 'edit'; revision: number; id: number; text: string }
  | { type: 'forget'; revision: number; id: number }

export interface CoachResult {
  memory: {
    revision: number
    entries: { id: number; text: string; scope: 'today' | 'profile' }[]
  }
  available: boolean
  reply?: string
  repeated?: boolean
}
