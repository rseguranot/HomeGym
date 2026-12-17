import { useState } from 'react'
import type { CoachCommand, CoachResult } from '../contracts/coach'

export type MemoryEdit = Extract<CoachCommand, { type: 'remember' | 'edit' | 'forget' }>

export function MemoryPanel({ memory, busy, save }: {
  memory: CoachResult['memory']
  busy: boolean
  save: (command: MemoryEdit) => Promise<boolean>
}) {
  const [note, write] = useState('')
  const [today, temporary] = useState(false)
  const [edit, select] = useState<{ id: number; revision: number }>()
  const stale = edit !== undefined && edit.revision !== memory.revision
  function cancel() {
    select(undefined)
    write('')
    temporary(false)
  }
  async function run(command: MemoryEdit) {
    if (await save(command)) cancel()
  }
  return (
    <details>
      <summary className="row">Memoria privada ({memory.entries.length})</summary>
      <p>Solo se guardan las notas que elijas. Usa datos ficticios.</p>
      {memory.entries.map((entry) => (
        <div key={entry.id}>
          <p>
            {entry.text} {entry.scope === 'today' ? '· Solo hoy' : ''}
          </p>
          <div className="tools">
            <button
              disabled={busy}
              onClick={() => {
                select({ id: entry.id, revision: memory.revision })
                write(entry.text)
                temporary(entry.scope === 'today')
              }}
            >
              Corregir
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void run({ type: 'forget', revision: memory.revision, id: entry.id })
              }
            >
              Olvidar
            </button>
          </div>
        </div>
      ))}
      {stale && <p role="alert">La memoria cambió. Cancela la edición y vuelve a elegir la nota.</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (stale || !note.trim()) return
          const revision = memory.revision
          void run(
            edit !== undefined
              ? { type: 'edit', revision, id: edit.id, text: note }
              : {
                  type: 'remember',
                  revision,
                  text: note,
                  scope: today ? 'today' : 'profile',
                },
          )
        }}
      >
        <label>
          Nota para el coach
          <input
            maxLength={320}
            required
            value={stale ? '' : note}
            disabled={busy || stale}
            onChange={(e) => write(e.target.value)}
            placeholder="Prefiero respuestas breves"
          />
        </label>
        {edit === undefined ? (
          <label className="questionnaire-option">
            <input
              type="checkbox"
              checked={today}
              disabled={busy}
              onChange={(e) => temporary(e.target.checked)}
            />
            Solo por hoy
          </label>
        ) : (
          <button type="button" className="row" disabled={busy} onClick={cancel}>
            Cancelar
          </button>
        )}
        <button className="large secondary" disabled={busy || stale || !note.trim()}>
          {edit === undefined ? 'Guardar recuerdo' : 'Guardar corrección'}
        </button>
      </form>
    </details>
  )
}
