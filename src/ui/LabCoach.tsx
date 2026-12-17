import { useEffect, useRef, useState } from 'react'
import { AccountRejection } from '../contracts/accounts'
import { labBudgetStep, type CoachCommand, type CoachResult, type LabBalance, type LabBudget } from '../contracts/coach'
import { Expired, sendLabCoach } from '../data/accountClient'
import { CoachReply } from './CoachReply'

function notice(label: string, balance: LabBalance) {
  if (!balance.limit) return `El límite ${label} está en cero.`
  if (balance.spent > balance.limit) return `El consumo supera el límite ${label}.`
  if (balance.threshold === 100) return `Se agotó el 100 % del límite ${label}.`
  if (balance.threshold === 80) return `Ya se usó al menos el 80 % del límite ${label}.`
}

function BudgetPanel({ budget, busy, run }: {
  budget: LabBudget
  busy: boolean
  run: (command: CoachCommand) => Promise<boolean>
}) {
  const [saved, setSaved] = useState(false)
  const { global, family, period } = budget
  const notices = [notice('general', global), notice('familiar', family)].filter(Boolean)
  return (
    <>
      {notices.length > 0 && <p role="alert">{notices.join(' ')}</p>}
      <details>
        <summary className="row">Presupuesto del coach</summary>
        <p>Mes {period} (UTC) · Cada consulta usa {labBudgetStep} microdólares ficticios.</p>
        <form
          key={[period, global.limit, family.limit].join('-')}
          onInput={() => setSaved(false)}
          onSubmit={async (event) => {
            event.preventDefault()
            if (!event.currentTarget.checkValidity()) return
            const values = new FormData(event.currentTarget)
            setSaved(await run({
              type: 'setBudget', period,
              global: Number(values.get('global')), family: Number(values.get('family')),
              expectedGlobal: global.limit, expectedFamily: family.limit,
            }))
          }}
        >
          {(['global', 'family'] as const).map((scope) => {
            const { limit, spent, held, available } = budget[scope]
            return (
              <div key={scope}>
                <p>
                  <strong>{scope === 'global' ? 'Todos los grupos' : 'Mi familia'}</strong>
                  {' · '}{spent} de {limit} usados · {available} disponibles
                  {held > 0 && ` · ${held} reservados`}
                </p>
                <label>
                  Límite {scope === 'global' ? 'general' : 'familiar'} (microdólares)
                  <input type="number" inputMode="numeric" name={scope} required min={0}
                    max={Number.MAX_SAFE_INTEGER} step={labBudgetStep} defaultValue={limit} disabled={busy} />
                </label>
              </div>
            )
          })}
          <p>Usa múltiplos de {labBudgetStep}. Con cero se pausan las consultas de ese grupo o de todos.</p>
          <button className="large secondary" disabled={busy}>Guardar límites</button>
          <p aria-live="polite">{saved && 'Límites guardados.'}</p>
        </form>
        <button className="row" disabled={busy} onClick={() => {
          setSaved(false)
          void run({ type: 'status' })
        }}>Actualizar presupuesto</button>
      </details>
    </>
  )
}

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
    if (active.current) return false
    const controller = new AbortController()
    active.current = controller
    lock(true)
    warn('')
    try {
      const next = await sendLabCoach(cmd, controller.signal).catch((error) => {
        if (controller.signal.aborted || cmd.type !== 'ask' ||
            !(error instanceof AccountRejection) || error.status !== 429) throw error
        // Otra sesión agotó el saldo. La denegación anterior conserva su ID.
        retry.current = null
        warn(error.message)
        return sendLabCoach({ type: 'status' }, controller.signal)
      })
      if (controller.signal.aborted) return false
      setData(next)
      if (cmd.type === 'ask' && next.reply) {
        ask('')
        retry.current = null
      } else if (cmd.type === 'remember' || cmd.type === 'edit' || cmd.type === 'forget') cancel()
      return true
    } catch (e) {
      if (controller.signal.aborted) return false
      if (e instanceof Expired || (e instanceof AccountRejection && [401, 403, 409].includes(e.status))) {
        setData(undefined)
        if (!(e instanceof AccountRejection && e.status === 409)) {
          cancel()
          ask('')
          retry.current = null
        }
      }
      warn(e instanceof Error ? e.message : 'No pudimos consultar. Intenta de nuevo.')
      return false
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
          <CoachReply reply={busy || error ? undefined : data.reply} />
          {data.budget ? (
            <BudgetPanel budget={data.budget} busy={busy} run={run} />
          ) : !data.available && (
            <button className="row" disabled={busy} onClick={() => void run({ type: 'status' })}>
              Actualizar disponibilidad
            </button>
          )}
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
