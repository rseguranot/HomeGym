import type { Store, Tx } from '../../server/port'
import { activeProfile, validId, type CoachAccount } from './profile'

export const memoryLimits = { entries: 64, text: 320, summary: 1600 } as const
export type MemoryScope = 'profile' | 'today'
type Duration = { scope: 'profile' } | { scope: 'today'; date: string; timeZone: string }
type Reminder = { id: number; text: string } & Duration
type Notebook = { revision: number; entries: Reminder[] }

const memoryKey = (profileId: string) => 'coach:memory:' + validId(profileId)
const localDate = (time: number, timeZone: string) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(time)

function normalize(text: string) {
  const summary = text.trim().replace(/\s+/gu, ' ')
  if (!summary || [...summary].length > memoryLimits.text) {
    throw new RangeError(`El resumen debe contener entre 1 y ${memoryLimits.text} caracteres.`)
  }
  return summary
}

/** La exportación lee solo la libreta del titular dentro de la misma transacción. */
export async function exportProfileMemory(tx: Tx, profileId: string, now: number) {
  const book = await tx.get<Notebook>(memoryKey(profileId))
  return book?.entries.filter(entry => entry.scope === 'profile' ||
    entry.date === localDate(now, entry.timeZone)) ?? []
}

/** Baja definitiva, dentro de la transacción de la cuenta. */
export function eraseProfileMemory(tx: Tx, profileId: string) {
  tx.remove(memoryKey(profileId))
}

/** Vincular a la cuenta autenticada en cada operación. No se almacena una conversación completa. */
export function coachMemory(store: Store, account: CoachAccount, timeZone: string, clock = Date.now) {
  const key = memoryKey(activeProfile(account).profileId)
  if (!timeZone) throw new RangeError('Falta la zona horaria del perfil.')
  const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' })

  function transact(edit?: { revision: number; apply: (book: Notebook, now: number) => void }) {
    const now = clock()
    return store.run(async tx => {
      const book = await tx.get<Notebook>(key) ?? { revision: 0, entries: [] }
      const previousSize = book.entries.length
      book.entries = book.entries.filter(entry => entry.scope === 'profile' ||
        entry.date === (entry.timeZone === timeZone ? dateFormat.format(now) : localDate(now, entry.timeZone)))
      if (edit) {
        if (edit.revision !== book.revision) throw new Error('La memoria cambió. Vuelve a consultarla.')
        edit.apply(book, now)
      }
      if (edit || book.entries.length !== previousSize) {
        book.revision++
        tx.put(key, book)
      }
      return book
    })
  }

  function change(revision: number, id: number, text?: string) {
    return transact({ revision, apply(book) {
      const index = book.entries.findIndex(entry => entry.id === id)
      if (index < 0) throw new Error('El recuerdo ya no está disponible.')
      const [original] = book.entries.splice(index, 1)
      if (text !== undefined) book.entries.push({ ...original, text })
    } })
  }

  return {
    view: () => transact(),
    add(revision: number, text: string, scope: MemoryScope) {
      const summary = normalize(text)
      if (scope !== 'today' && scope !== 'profile') throw new RangeError('Duración de recuerdo inválida.')
      return transact({ revision, apply(book, now) {
        if (book.entries.length >= memoryLimits.entries) throw new RangeError('La memoria está llena.')
        const duration: Duration = scope === 'today'
          ? { scope, date: dateFormat.format(now), timeZone }
          : { scope }
        book.entries.push({ id: book.revision + 1, text: summary, ...duration })
      } })
    },
    correct: (revision: number, id: number, text: string) => change(revision, id, normalize(text)),
    remove: (revision: number, id: number) => change(revision, id),
    async summary() {
      const { entries } = await transact()
      const lines: string[] = []
      let remaining: number = memoryLimits.summary
      for (const entry of entries.reverse()) {
        const line = (entry.scope === 'today' ? 'Solo hoy · ' : '') + entry.text
        const length = [...line].length + (lines.length ? 1 : 0)
        if (length > remaining) continue
        remaining -= length
        lines.push(line)
      }
      return lines.join('\n')
    },
  }
}
