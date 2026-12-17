import { useEffect, useRef, useState } from 'react'
import { AccountRejection } from '../contracts/accounts'
import type { CoachCommand, CoachResult } from '../contracts/coach'
import { sendLabCoach } from '../data/accountClient'

// El laboratorio usa el diálogo y los controles de la demo. La respuesta solo vive aquí.
export function LabCoach() {
  const [data, setData] = useState<CoachResult>()
  const [question, ask] = useState('')
  const [note, write] = useState('')
  const [today, temporary] = useState(false)
  const [edit, select] = useState<number>()
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const active = useRef<AbortController | null>(null)
  const retry = useRef<Extract<CoachCommand, { type: 'ask' }> | null>(null)
  function cancel() {
    select(undefined)
    write('')
    temporary(false)
  }
  async function run(cmd: CoachCommand) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    lock(true)
    warn('')
    try {
      const next = await sendLabCoach(cmd, controller.signal)
      if (controller.signal.aborted) return
      setData(next)
      if (cmd.type === 'ask') {
        ask('')
        retry.current = null
      } else cancel()
    } catch (e) {
      if (controller.signal.aborted) return
      if (e instanceof AccountRejection) {
        if (e.status === 429) setData((prev) => prev && { ...prev, available: false })
        if (e.status === 409 || e.status === 403) setData(undefined)
      }
      warn(e instanceof Error ? e.message : 'No pudimos consultar. Intenta de nuevo.')
    } finally {
      if (active.current === controller) {
        lock(false)
        active.current = null
      }
    }
  }
  useEffect(() => {
    void run({ type: 'status' })
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [])
  return (
    <>
      <p className="eyebrow">Simulación local · Sin gasto real</p>
      {error && <p role="alert">{error}</p>}
      {!data ? (
        <button disabled={busy} className="row" onClick={() => void run({ type: 'status' })}>
          {busy ? 'Cargando…' : 'Actualizar'}
        </button>
      ) : (
        <>
          {data.available ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!question.trim()) return
                if (retry.current?.text !== question)
                  retry.current = { type: 'ask', text: question, id: crypto.randomUUID() }
                void run(retry.current)
              }}
            >
              <label>
                Pregunta sobre tu plan
                <input
                  value={question}
                  disabled={busy}
                  onChange={(e) => ask(e.target.value)}
                  required
                  maxLength={320}
                  placeholder="¿Qué me toca hoy?"
                />
              </label>
              <button className="large primary" disabled={busy || !question.trim()}>
                Consultar
              </button>
            </form>
          ) : (
            <p>Consultas en pausa por el límite de prueba. Tu plan sigue disponible.</p>
          )}
          <p role="status">{data.reply}</p>
          <details>
            <summary className="row">Memoria privada ({data.memory.entries.length})</summary>
            <p>Solo se guardan las notas que elijas. Usa datos ficticios.</p>
            {data.memory.entries.map((entry) => (
              <div key={entry.id}>
                <p>
                  {entry.text} {entry.scope === 'today' ? '· Solo hoy' : ''}
                </p>
                <div className="tools">
                  <button
                    disabled={busy}
                    onClick={() => {
                      select(entry.id)
                      write(entry.text)
                      temporary(entry.scope === 'today')
                    }}
                  >
                    Corregir
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run({ type: 'forget', revision: data.memory.revision, id: entry.id })
                    }
                  >
                    Olvidar
                  </button>
                </div>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!note.trim()) return
                const revision = data.memory.revision
                void run(
                  edit !== undefined
                    ? { type: 'edit', revision, id: edit, text: note }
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
                  value={note}
                  disabled={busy}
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
              <button className="large secondary" disabled={busy || !note.trim()}>
                {edit === undefined ? 'Guardar recuerdo' : 'Guardar corrección'}
              </button>
            </form>
          </details>
        </>
      )}
    </>
  )
}
