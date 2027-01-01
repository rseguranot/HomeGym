import { MemoryPanel } from './MemoryPanel'
import { useEffect, useRef, useState } from 'react'
import { AccountRejection } from '../contracts/accounts'
import { BudgetPanel } from './BudgetPanel'
import type { CoachCommand, CoachResult } from '../contracts/coach'
import { Expired, sendLabCoach } from '../data/accountClient'
import { CoachReply } from './CoachReply'
import { routineRequest } from '../coach/routine-request'
import { trainingStore, type Today } from '../training'

// El laboratorio usa el diálogo y los controles de la demo. La respuesta solo vive aquí.
interface RoutineContext {
  profileId: string
  date: string
  revision: number
  workoutId?: string
  review: (options: Today) => void
}

class UnconfirmedBudget extends Error {}

function uncertainResponse(error: unknown) {
  return error instanceof TypeError || error instanceof SyntaxError ||
    (error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name)) ||
    (error instanceof AccountRejection && error.status >= 500)
}

async function confirmBudget(change: Extract<CoachCommand, { type: 'setBudget' }>, signal: AbortSignal) {
  // El servidor puede haber guardado ambos límites. Consultar la misma familia sin reenviar el borrador.
  const current = await sendLabCoach({ type: 'budgetStatus', familyId: change.familyId }, signal).catch(error => {
    if (!uncertainResponse(error)) throw error
  })
  const budget = current?.budget
  const row = current?.budgetFamilies?.find(family => family.id === change.familyId)
  if (!current || current.budgetFamilyId !== change.familyId || budget?.period !== change.period ||
      budget.global.limit !== change.global || budget.family.limit !== change.family || row?.balance.limit !== change.family)
    throw new UnconfirmedBudget('No pudimos confirmar los límites. Actualiza antes de volver a editar.')
  return current
}

export function LabCoach({ routine }: { routine?: RoutineContext }) {
  const [data, setData] = useState<CoachResult>()
  const [question, ask] = useState('')
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const active = useRef<AbortController | null>(null)
  const retry = useRef<Extract<CoachCommand, { type: 'ask' }> | null>(null)
  async function run(cmd: CoachCommand) {
    if (active.current) return false
    const controller = new AbortController()
    active.current = controller
    lock(true)
    warn('')
    try {
      const next = await sendLabCoach(cmd, controller.signal).catch((error) => {
        if (controller.signal.aborted) throw error
        if (cmd.type === 'setBudget' && cmd.familyId && uncertainResponse(error))
          return confirmBudget(cmd, controller.signal)
        if (cmd.type !== 'ask' || !(error instanceof AccountRejection) || error.status !== 429) throw error
        // Otra sesión agotó el saldo. La denegación anterior conserva su ID.
        retry.current = null
        warn(error.message)
        return sendLabCoach({ type: 'status' }, controller.signal)
      })
      if (controller.signal.aborted) return false
      if (cmd.type === 'previewRoutine' && next.routine && routine) {
        const proposal = next.routine
        if (proposal.date !== routine.date || proposal.workoutId !== routine.workoutId ||
            proposal.revision !== routine.revision) {
          setData({ ...next, routine: undefined, reply: undefined })
          warn('El calendario cambió. Actualiza antes de volver a pedir la rutina.')
          return false
        }
        const saved = await trainingStore.read(routine.profileId, proposal.workoutId)
        if (controller.signal.aborted) return false
        if (saved) {
          setData({ ...next, routine: undefined, reply: 'Ya empezaste esta sesión. Puedes abrirla en Entrenamiento.' })
          return false
        }
      }
      setData(next)
      if ((cmd.type === 'ask' || cmd.type === 'previewRoutine') && next.reply) {
        ask('')
        retry.current = null
      }
      return true
    } catch (e) {
      if (controller.signal.aborted) return false
      if (e instanceof Expired || (e instanceof AccountRejection && [401, 403, 404].includes(e.status))) {
        setData(undefined)
        ask('')
        retry.current = null
      } else if (e instanceof UnconfirmedBudget || (e instanceof AccountRejection && e.status === 409)) {
        setData(undefined)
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
                const text = question.trim()
                if (!text) return
                if (routine && routineRequest(text)) {
                  retry.current = null
                  setData(previous => previous && { ...previous, routine: undefined })
                  void run({ type: 'previewRoutine', text, date: routine.date, revision: routine.revision })
                  return
                }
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
                  onChange={(e) => {
                    ask(e.target.value)
                    if (data.routine) setData(previous => previous && { ...previous, routine: undefined, reply: undefined })
                  }}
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
          {!busy && !error && routine && data.routine && (
            <button type="button" className="large secondary" onClick={() => {
              if (data.routine) routine.review(data.routine.options)
            }}>Revisar en Entrenamiento</button>
          )}
          {data.budget ? (
            <BudgetPanel budget={data.budget} families={data.budgetFamilies}
              selectedId={data.budgetFamilyId} busy={busy} run={run} />
          ) : !data.available && (
            <button className="row" disabled={busy} onClick={() => void run({ type: 'status' })}>
              Actualizar disponibilidad
            </button>
          )}
          <MemoryPanel memory={data.memory} busy={busy} save={run} />
        </>
      )}
    </>
  )
}
