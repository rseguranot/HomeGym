export interface Feedback {
  readonly feeling: string
  readonly difficulty: 'Fácil' | 'Adecuada' | 'Muy difícil'
  readonly shortOnTime?: boolean
}

export type Command =
  | { type: 'pause' | 'discomfort' | 'resume' | 'restart' | 'slower' | 'demo' | 'change'
      | 'extend-rest' | 'finish' | 'confirm' | 'cancel' }
  | { type: 'correct'; reps: number }
  | { type: 'feedback'; feedback: Feedback }

/** Los dos controles entregan la misma orden. Conservar el id al reintentar. */
export type SessionEvent =
  | { type: 'tick' | 'close'; atMs: number }
  | { type: 'command'; atMs: number; id: string; source: 'voice' | 'touch'; command: Command }

const phrases = new Map<string, Exclude<Command['type'], 'correct' | 'feedback'>>([
  ['pausa', 'pause'], ['pausar', 'pause'], ['interrupcion', 'pause'],
  ['me duele', 'discomfort'], ['molestia', 'discomfort'], ['tengo una molestia', 'discomfort'],
  ['continuar', 'resume'], ['reanudar', 'resume'], ['reiniciar serie', 'restart'],
  ['mas despacio', 'slower'], ['repetir demostracion', 'demo'], ['cambiar ejercicio', 'change'],
  ['descansar un poco mas', 'extend-rest'], ['terminar entrenamiento', 'finish'],
  ['confirmar', 'confirm'], ['cancelar', 'cancel'],
])
const numbers = ['cero', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve',
  'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciseis', 'diecisiete', 'dieciocho',
  'diecinueve', 'veinte']

/** Vocabulario local para una transcripción final. No almacena ni interpreta texto libre. */
export function voiceCommand(transcript: string): Command | null {
  const text = transcript.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[¡!¿?.,]/g, ' ').trim().replace(/\s+/g, ' ')
  const type = phrases.get(text)
  if (type) return { type }
  const number = /^(?:hice |fueron )?([a-z]+|\d+)(?: repeticion(?:es)?)?$/.exec(text)?.[1]
  if (!number) return null
  const reps = /^\d+$/.test(number) ? Number(number) : numbers.indexOf(number === 'uno' ? 'una' : number)
  return Number.isSafeInteger(reps) && reps >= 0 ? { type: 'correct', reps } : null
}
