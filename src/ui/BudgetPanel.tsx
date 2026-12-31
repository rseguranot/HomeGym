import { useState } from 'react'
import { labBudgetStep, type CoachCommand, type LabBalance, type LabBudget, type LabBudgetFamily } from '../contracts/coach'
import './budget-panel.css'

function notice(label: string, balance: LabBalance) {
  if (!balance.limit) return `El límite ${label} está en cero.`
  if (balance.spent > balance.limit) return `El consumo supera el límite ${label}.`
  if (balance.threshold === 100) return `Se agotó el 100 % del límite ${label}.`
  if (balance.threshold === 80) return `Ya se usó al menos el 80 % del límite ${label}.`
}

function Balance({ balance }: { balance: LabBalance }) {
  const { limit, spent, held, available } = balance
  return <small>{spent} de {limit} usados · {available} disponibles{held > 0 && ' · ' + held + ' reservados'}</small>
}

function Limit({ scope, limit }: { scope: 'global' | 'family'; limit: number }) {
  return <label>
    Límite {scope === 'global' ? 'general' : 'familiar'} (microdólares)
    <input type="number" inputMode="numeric" name={scope} required min={0}
      max={Number.MAX_SAFE_INTEGER} step={labBudgetStep} defaultValue={limit} />
  </label>
}

export function BudgetPanel({ budget, families, selectedId, busy, run }: {
  budget: LabBudget
  families?: LabBudgetFamily[]
  selectedId?: string
  busy: boolean
  run: (command: CoachCommand) => Promise<boolean>
}) {
  const [saved, setSaved] = useState(false)
  const [choice, choose] = useState<string>()
  const [version, reset] = useState(0)
  const { global, period } = budget
  const selected = families?.find(row => row.id === (choice ?? selectedId))
  const notices = [notice('general', global), notice('familiar', selected?.balance ?? budget.family)].filter(Boolean)

  async function refresh() {
    setSaved(false)
    const ok = await run({ type: 'budgetStatus', ...(selected && { familyId: selected.id }) })
    if (ok) {
      choose(undefined)
      reset(v => v + 1)
    }
  }

  return <>
    {notices.length > 0 && <p role="alert">{notices.join(' ')}</p>}
    <details className="hg-budget" onToggle={event => {
      if (event.currentTarget.open && !families && !busy) void refresh()
    }}>
      <summary className="row">Presupuesto del coach</summary>
      <p>Mes {period} (UTC) · Cada consulta usa {labBudgetStep} microdólares ficticios.</p>
      {selected && families ? <form key={version} onInput={() => setSaved(false)}
        onSubmit={async event => {
          event.preventDefault()
          if (busy || !event.currentTarget.checkValidity()) return
          const values = new FormData(event.currentTarget)
          const ok = await run({
            type: 'setBudget', period, familyId: selected.id,
            global: Number(values.get('global')), family: Number(values.get('family')),
            expectedGlobal: global.limit, expectedFamily: selected.balance.limit,
          })
          if (ok) {
            choose(undefined)
            reset(v => v + 1)
          }
          setSaved(ok)
        }}>
        <fieldset disabled={busy}>
          <div className="hg-budget-global">
            <strong>Todos los grupos</strong>
            <Balance balance={global} />
          </div>
          <Limit scope="global" limit={global.limit} />
          <fieldset>
            <legend>Familia que editas</legend>
            {families.map(row => <label className="hg-budget-row" key={row.id}>
              <span><strong>{row.name}</strong><Balance balance={row.balance} /></span>
              <input type="radio" name="familyId" value={row.id} checked={row.id === selected.id}
                onChange={() => { choose(row.id); setSaved(false) }} />
            </label>)}
          </fieldset>
          <Limit key={selected.id} scope="family" limit={selected.balance.limit} />
          <p>Usa múltiplos de {labBudgetStep}. Con cero se pausan las consultas de ese grupo o de todos.</p>
          <button className="large primary">Guardar límites</button>
        </fieldset>
        <p aria-live="polite">{saved && 'Límites guardados.'}</p>
      </form> : <p role="status">{busy ? 'Consultando saldos…' : 'Actualiza los saldos para editar los límites.'}</p>}
      <button className="row" disabled={busy} onClick={() => void refresh()}>Actualizar presupuesto</button>
    </details>
  </>
}
