import type { AccountCommand, AccountView } from '../../src/contracts/accounts'
import { deleteJournalDay, editJournal, type Journal } from '../../src/progress/journal'
import { Denied, type Tx } from '../port'

type Command = Extract<AccountCommand, { type: 'readJournal' | 'saveJournal' | 'removeJournal' }>
const calendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
})
const key = (id: string) => 'journal:' + id

export async function loadJournal(tx: Tx, id: string): Promise<Journal> {
  return await tx.get<Journal>(key(id)) ?? { revision: 0, records: [] }
}

export function eraseJournal(tx: Tx, id: string) {
  tx.remove(key(id))
}

export async function accountJournal(tx: Tx, view: AccountView, now: number, cmd: Command): Promise<Journal> {
  const id = view.snapshot?.profile.id
  const age = view.snapshot?.answers.age
  if (!id || view.status !== 'active' || !view.family?.members.some(member => member.id === id) ||
      age === undefined) throw new Denied('Necesitas un perfil activo con edad confirmada.')
  const current = await loadJournal(tx, id)
  if (cmd.type === 'readJournal') return current
  if (cmd.revision !== current.revision)
    throw new Denied('La bitácora cambió. Revisa los registros antes de editar.', 409)
  let next: Journal
  try {
    next = cmd.type === 'removeJournal'
      ? deleteJournalDay(current, cmd.date)
      : editJournal(current, cmd.day, age, calendar.format(now), cmd.originalDate)
  } catch (error) {
    throw new Denied(error instanceof Error ? error.message : 'Revisa el registro.', 400)
  }
  // Mantener margen para el formato del almacén, sin descartar entradas antiguas.
  if (Buffer.byteLength(JSON.stringify(next)) > 192 * 1024)
    throw new Denied('La bitácora alcanzó su límite de almacenamiento.', 413)
  tx.put(key(id), next)
  return next
}
