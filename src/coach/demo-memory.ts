import { openDB, unwrap, type DBSchema } from 'idb'
import type { Store } from '../../server/port'
import type { CoachCommand, CoachResult } from '../contracts/coach'
import { coachMemory } from './memory'

type MemoryCommand = Extract<CoachCommand, { type: 'status' | 'remember' | 'edit' | 'forget' }>

interface MemoryDB extends DBSchema {
  memories: { key: string; value: unknown }
}

// coachMemory genera la clave por perfil. Hasta una consulta puede retirar
// recuerdos vencidos, así que la lectura y la revisión comparten la escritura.
const demoStore: Store = {
  async run(operation) {
    const db = await openDB<MemoryDB>('homegym-demo-coach', 1, {
      upgrade(database) { database.createObjectStore('memories') },
    })
    try {
      const tx = db.transaction('memories', 'readwrite')
      try {
        // Tx.put y Tx.remove son síncronos. Las solicitudes nativas quedan
        // en la cola de IndexedDB y tx.done confirma o rechaza el conjunto.
        const store = unwrap(tx.store)
        const result = await operation({
          get<T>(key: string) { return tx.store.get(key) as Promise<T | undefined> },
          put(key, value) { store.put(value, key) },
          remove(key) { store.delete(key) },
        })
        await tx.done
        return result
      } catch (error) {
        try { tx.abort() } catch { /* La transacción ya terminó. */ }
        await tx.done.catch(() => undefined)
        throw error
      }
    } finally {
      db.close()
    }
  },
}

/** Solo para el perfil de la demo local. La cuenta de laboratorio usa su propio servidor. */
export async function demoMemory(profileId: string, command: MemoryCommand): Promise<CoachResult['memory']> {
  const book = coachMemory(demoStore, {
    status: 'active', familyId: 'demo', snapshot: { profile: { id: profileId } },
  }, Intl.DateTimeFormat().resolvedOptions().timeZone)

  function execute() {
    switch (command.type) {
      case 'status': return book.view()
      case 'remember': return book.add(command.revision, command.text, command.scope)
      case 'edit': return book.correct(command.revision, command.id, command.text)
      case 'forget': return book.remove(command.revision, command.id)
    }
  }
  const { revision, entries } = await execute()
  return { revision, entries: entries.map(({ id, text, scope }) => ({ id, text, scope })) }
}
