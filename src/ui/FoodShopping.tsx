import { useState, type FormEvent } from 'react'
import { ChevronDown, RefreshCw, UsersRound } from 'lucide-react'
import { menuWeek, type Amount, type ShoppingItem, type Stock } from '../food'
import { key } from '../food/catalog'
import type { FoodState, ReadyFood } from '../integration/food'
import { local, Modal } from './Shared'
import './food-shopping.css'

type Props = {
  food: ReadyFood
  onSaved: (next: FoodState) => void
  close: () => void
  onHousehold?: () => void
}

const fields = [
  ['purchased', 'Comprado'],
  ['pantry', 'Despensa'],
] as const
const dates = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short', year: 'numeric' })
const numbers = new Intl.NumberFormat('es-DO', { maximumSignificantDigits: 12 })

function alphabetical(a: Amount, b: Amount) {
  return a.ingredient.localeCompare(b.ingredient, 'es')
}

function range(days: ReadyFood['plan']['menu']['days']) {
  return dates.formatRange(local(days[0].date), local(days[days.length - 1].date))
}

function amount({ unit, quantity }: Amount, value = quantity) {
  return numbers.format(value) + ' ' + (unit === 'unidad' && value !== 1 ? 'unidades' : unit)
}

export function ShoppingPreview({ items }: { items: readonly ShoppingItem[] }) {
  const pending = items.filter(item => item.toBuy > 0).sort(alphabetical)
  return <details>
    <summary className="row">Compras previstas <ChevronDown size={18} aria-hidden="true" /></summary>
    <section aria-label="Compras previstas">
      <p>Estimación para el menú de la próxima semana según las porciones confirmadas y los sobrantes previstos.</p>
      {pending.map(item => <div key={item.ingredient} className="row">
        <strong>{item.ingredient}</strong>
        <span>{amount(item, item.toBuy)}</span>
      </div>)}
      {!pending.length && <p>No hay compras pendientes para este menú.</p>}
    </section>
  </details>
}

function available(entries: readonly Amount[] = [], ingredient: string) {
  const quantity = entries.reduce(
    (total, item) => (key(item.ingredient) === ingredient ? total + item.quantity : total),
    0,
  )
  return quantity ? String(Number(quantity.toPrecision(12))) : ''
}

function StockRow({ item, stock }: { item: Amount | ShoppingItem; stock: Stock }) {
  const { ingredient, unit } = item
  const planned = 'toBuy' in item
  const unitLabel = unit === 'unidad' ? 'unidades' : unit
  return (
    <details>
      <summary className="row">
        <strong>{ingredient}</strong>
        <span>{planned ? (item.toBuy ? amount(item, item.toBuy) : 'Completo') : amount(item)}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      {planned && (
        <p>
          Necesitas {amount(item)} · Ya tienes {amount(item, item.covered)}
        </p>
      )}
      <div className="stock-fields">
        {fields.map(([field, label]) => (
          <label key={field}>
            {label} ({unitLabel})
            <input
              aria-label={label + ' de ' + ingredient + ' (' + unitLabel + ')'}
              name={field + ':' + ingredient}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              defaultValue={available(stock[field], ingredient)}
            />
          </label>
        ))}
      </div>
    </details>
  )
}

function FreshWeeks({ food }: { food: ReadyFood }) {
  const weeks = food.purchases.freshWeeks
  const [index, select] = useState(0)
  return (
    <details>
      <summary className="row">
        Frescos por semana <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <p>Lo que falta comprar cada semana ya está incluido en la lista general.</p>
      <label>
        Semana
        <select value={index} onChange={(event) => select(Number(event.target.value))}>
          {weeks.map(({ monday }, i) => (
            <option key={monday} value={i}>
              {range(menuWeek(food.plan.menu, monday).days)}
            </option>
          ))}
        </select>
      </label>
      {[...weeks[index].items].sort(alphabetical).map((item) => (
        <div className="row" key={item.ingredient}>
          <strong>{item.ingredient}</strong>
          <span>{item.toBuy ? amount(item, item.toBuy) : 'Completo'}</span>
        </div>
      ))}
      {!weeks[index].items.length && <p>Esta semana no hay productos frescos.</p>}
    </details>
  )
}

function ShoppingList({ food, onSaved, onHousehold }: Omit<Props, 'close'>) {
  const { menu, period } = food.plan
  const { stock } = food.inventory
  const general = [...food.purchases.general].sort(alphabetical)
  const leftovers = [...food.purchases.leftovers].sort(alphabetical)
  const extra = leftovers.filter(
    (item) => !general.some((row) => row.ingredient === item.ingredient),
  )
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [message, setMessage] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const next = { ...stock }
    setProblem('')
    setMessage('')
    // El menú y el inventario determinan las unidades. El formulario solo aporta cantidades.
    for (const { ingredient, unit } of [...general, ...extra]) {
      for (const [field] of fields) {
        const input = form.elements.namedItem(field + ':' + ingredient)
        if (!(input instanceof HTMLInputElement) || input.value === input.defaultValue) continue
        const value = input.value.trim().replace(',', '.')
        const quantity = Number(value)
        if ((value && !/^(?:\d+\.?\d*|\.\d+)$/.test(value)) || !Number.isFinite(quantity)) {
          setProblem('Revisa la cantidad de ' + ingredient + '. Usa cero o un número positivo.')
          input.closest('details')!.open = true
          input.focus()
          return
        }
        const entries = (next[field] ?? []).filter((row) => key(row.ingredient) !== ingredient)
        if (quantity) entries.push({ ingredient, unit, quantity })
        next[field] = entries
      }
    }
    setBusy(true)
    try {
      const state = await food.saveStock(next)
      if (!form.isConnected) return
      setMessage('Compras guardadas y lista recalculada.')
      onSaved(state)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'No se pudo guardar la despensa.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="food-shopping">
      <p className="eyebrow">
        Mi lista · {'month' in period ? 'Mes completo' : period.days + ' días'}
      </p>
      <h3>{range(menu.days)}</h3>
      {onHousehold && (
        <button type="button" className="large secondary" disabled={busy} onClick={onHousehold}>
          Compra conjunta <UsersRound size={20} aria-hidden="true" />
        </button>
      )}
      <FreshWeeks food={food} />
      <details>
        <summary className="row">
          Sobrantes <ChevronDown size={18} aria-hidden="true" />
        </summary>
        {leftovers.length ? (
          leftovers.map((item) => (
            <div key={item.ingredient} className="row">
              <strong>{item.ingredient}</strong>
              <span>{amount(item)}</span>
            </div>
          ))
        ) : (
          <p>Sin sobrantes para este período.</p>
        )}
      </details>
      <form
        key={food.inventory.revision}
        onSubmit={save}
        onChange={() => {
          setMessage('Cambios sin guardar.')
          setProblem('')
        }}
      >
        <h3>Lista general</h3>
        <p>
          Aquí ves lo que falta comprar. Abre cada ingrediente y anota por separado lo que compraste
          y lo que ya tenías en casa.
        </p>
        <fieldset disabled={busy} aria-label="Cantidades por ingrediente">
          {general.map((item) => (
            <StockRow key={item.ingredient} item={item} stock={stock} />
          ))}
          {extra.length > 0 && (
            <>
              <h3>Fuera del menú</h3>
              <p>Estas cantidades te quedan disponibles.</p>
              {extra.map((item) => (
                <StockRow key={item.ingredient} item={item} stock={stock} />
              ))}
            </>
          )}
        </fieldset>
        <div className="accept">
          {problem && <p role="alert">{problem}</p>}
          {message && <p role="status">{message}</p>}
          <button type="submit" className="large primary" disabled={busy}>
            {busy ? 'Guardando…' : 'Guardar y recalcular'}{' '}
            <RefreshCw size={18} aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  )
}

export function FoodShopping({ food, onSaved, close, onHousehold }: Props) {
  const { profileId, householdId, monday, revision } = food.plan.agenda
  return (
    <Modal title="Compras" close={close}>
      <ShoppingList
        key={JSON.stringify([profileId, householdId, monday, revision, food.plan.period])}
        food={food}
        onSaved={onSaved}
        onHousehold={onHousehold}
      />
    </Modal>
  )
}
