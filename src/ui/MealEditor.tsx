import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, Plus, Trash2, X } from 'lucide-react'
import { recipeAmounts, type MealDraft, type MealReview } from '../food'
import { profileRules, slots } from '../food/catalog'
import type { FoodState, ReadyFood } from '../integration/food'
import { label, Modal } from './Shared'
import './meal-editor.css'

interface Props {
  food: ReadyFood
  connected: boolean
  draft: MealDraft
  editing: boolean
  onSaved: (next: FoodState) => void
  close: () => void
}

const issues: Record<MealReview['issues'][number], string> = {
  portion: 'Indica una cantidad de porciones mayor que cero.',
  ingredients: 'Revisa los ingredientes, sus cantidades y la casilla de verificación.',
  restriction: 'Hay un ingrediente incompatible con tus restricciones.',
  calories: 'Ingresa las kcal estimadas de toda la comida. Puedes indicar cero.',
}

function decimal(value: string) {
  const text = value.trim().replace(',', '.')
  return /^(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN
}

const format = (n: number) => n.toLocaleString('es-DO', { maximumSignificantDigits: 12 })

function ingredientOptions(food: ReadyFood) {
  // Las pausas por gusto solo afectan las sugerencias del menú.
  const rules = profileRules({ ...food.plan.profile, exclusions: [] })
  const names = slots.flatMap((_, i) =>
    rules.options(i, food.plan.agenda.monday, 0).flatMap((recipe) => recipe.ingredients),
  )
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'es'))
}

export function MealEditor(props: Props) {
  const { food, draft, editing, close } = props
  if (
    draft.profileId !== food.plan.profile.id ||
    !food.plan.menu.days.some((day) => day.date === draft.date) ||
    (editing && !food.diary.entries.some((entry) => entry.id === draft.id))
  ) {
    return (
      <Modal title="Revisar comida" close={close}>
        <p role="alert">Vuelve a abrir la comida desde tu diario actual.</p>
      </Modal>
    )
  }
  return <Editor key={JSON.stringify([draft.profileId, draft.id, editing])} {...props} />
}

function Editor({ food, connected, draft, editing, onSaved, close }: Props) {
  const options = useMemo(() => ingredientOptions(food), [food])
  const [rows, setRows] = useState(() =>
    draft.ingredients.length
      ? draft.ingredients.map((item, key) => ({ ...item, key, quantity: String(item.quantity) }))
      : [{ key: 0, ingredient: '', quantity: '', unit: 'g' as const }],
  )
  const nextKey = useRef(rows.length)
  const [step, setStep] = useState<'form' | 'delete' | MealReview>('form')
  const [message, setMessage] = useState<{ text: string; error: boolean }>()
  const [busy, setBusy] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const previous = useRef<HTMLInputElement>(null)
  const summary = useRef<HTMLHeadingElement>(null)
  const notice = useRef<HTMLParagraphElement>(null)
  const verified = useRef<HTMLInputElement>(null)
  const focusRow = useRef<number | null>(null)
  const returning = useRef(false)
  // Solo la copia que creó la revisión puede confirmar exactamente lo mostrado.
  const [reviewedWith, setReviewedWith] = useState<ReadyFood>()
  const pending = food.pending.find(item => item.meal.id === draft.id)
  const localAdd = pending?.localOnly && pending.mode !== 'edit' && pending.mode !== 'remove'
  const saveOffline = !connected && food.allowOfflineSave && (!pending || pending.localOnly)
  const hold = !connected && !saveOffline ? 'Vuelve a conectarte para guardar esta comida.'
    : food.offline && !saveOffline ? 'El menú o el diario cambió. Vuelve a abrir la comida para revisarla.'
    : step !== 'form' && reviewedWith !== food ? 'Vuelve a editar y revisa la comida antes de confirmar.' : ''

  useEffect(() => {
    if (step !== 'form') {
      summary.current?.focus()
      returning.current = true
    } else if (returning.current) {
      form.current!.querySelector('input')?.focus()
    }
  }, [step])
  useEffect(() => {
    if (message) notice.current?.focus()
  }, [message])
  useEffect(() => {
    if (!busy) return
    const dialog = form.current?.closest('dialog')
    const preventClose = (event: Event) => event.preventDefault()
    dialog?.addEventListener('cancel', preventClose)
    return () => dialog?.removeEventListener('cancel', preventClose)
  }, [busy])
  useEffect(() => {
    if (focusRow.current === null) return
    const fields = form.current!.querySelectorAll<HTMLSelectElement>('[name=ingredient]')
    const target =
      fields[Math.min(focusRow.current, fields.length - 1)] ?? form.current!.querySelector('button')
    target?.focus()
    focusRow.current = null
  }, [rows])

  function changeRows(next: typeof rows, focus?: number) {
    verified.current!.checked = false
    setMessage(undefined)
    focusRow.current = focus ?? null
    setRows(next)
  }

  function inspect(consult: boolean) {
    const data = new FormData(form.current!)
    const field = (key: string) => String(data.get(key) ?? '').trim()
    const meal: MealDraft = {
      ...draft,
      title: field('title'),
      date: field('date'),
      slot: field('slot'),
      portions: decimal(field('portions')),
      portionUncertain: false,
      estimatedKcal: decimal(field('kcal')),
      ingredientsVerified: verified.current!.checked,
      ingredients: rows.map(({ ingredient, quantity, unit }) => ({
        ingredient,
        quantity: decimal(quantity),
        unit,
      })),
    }
    try {
      if (!meal.title) throw new Error('Escribe el nombre del plato.')
      // consult revisa una ingesta nueva. En una edición, review descuenta la
      // ingesta original antes de calcular el total del día.
      let review: MealReview
      if (editing) {
        review = food.review(meal, 'edit')
      } else {
        const referenceKcal = field('reference') ? decimal(field('reference')) : undefined
        if (referenceKcal !== undefined && !(Number.isFinite(referenceKcal) && referenceKcal > 0))
          throw new Error('Revisa la referencia diaria o deja ese campo en blanco.')
        const answer = food.consult(meal, {
          referenceKcal,
          previousSlotsConfirmed: data.has('previous'),
        })
        review = answer.review
        if (consult) {
          setMessage({ text: answer.text, error: review.issues.length > 0 })
          return
        }
      }
      if (review.issues.length)
        throw new Error(review.issues.map((issue) => issues[issue]).join(' '))
      setMessage(undefined)
      setReviewedWith(food)
      setStep(review)
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : 'Revisa los datos del plato.',
        error: true,
      })
    }
  }

  async function save() {
    if (busy || hold || step === 'form') return
    setBusy(true)
    try {
      // confirm necesita el mismo objeto de revisión que se mostró en pantalla.
      const next = step === 'delete' ? await food.remove(draft.id) : await food.confirm(step, true)
      onSaved(next)
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : 'No se pudo actualizar el diario.',
        error: true,
      })
      setBusy(false)
    }
  }

  const title =
    step === 'form'
      ? editing
        ? 'Editar comida'
        : 'Agregar comida'
      : step === 'delete'
        ? 'Eliminar comida'
        : 'Revisar comida'
  const shown = typeof step === 'object' ? step.draft : draft
  const feedback = message && (
    <p ref={notice} tabIndex={-1} role={message.error ? 'alert' : 'status'}>
      {message.text}
    </p>
  )
  return (
    <Modal title={title} close={busy ? () => {} : close}>
      {hold && <p role="status">{hold}</p>}
      {saveOffline && !hold && <p role="status">{localAdd
        ? 'Esta comida aún no se ha enviado. Los cambios solo afectan a la copia de este dispositivo.'
        : step === 'delete'
          ? 'Puedes deshacer la eliminación antes del envío. Al volver la red se aplicará si el diario sigue igual.'
          : editing
            ? 'Al volver la conexión se aplicará el cambio si el diario sigue igual.'
            : 'Al confirmar, la comida quedará en este dispositivo hasta que vuelva la conexión.'}</p>}
      <form
        ref={form}
        className="meal-editor"
        hidden={step !== 'form'}
        autoComplete="off"
        onChange={(event) => {
          setMessage(undefined)
          const target = event.target
          if (
            target instanceof HTMLSelectElement &&
            previous.current &&
            (target.name === 'date' || target.name === 'slot')
          )
            previous.current.checked = false
        }}
        onSubmit={(e) => {
          e.preventDefault()
          inspect(false)
        }}
      >
        <label>
          Plato
          <input name="title" defaultValue={draft.title} placeholder="Nombre de la comida" />
        </label>
        <label>
          Fecha
          <select name="date" defaultValue={draft.date}>
            {food.plan.menu.days.map((day) => (
              <option key={day.date} value={day.date}>
                {label(day.date)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Turno
          <select name="slot" defaultValue={draft.slot}>
            {slots.map((slot) => (
              <option key={slot}>{slot}</option>
            ))}
          </select>
        </label>
        <label>
          Porciones
          <input
            name="portions"
            inputMode="decimal"
            placeholder="Ej. 1,5"
            defaultValue={draft.portionUncertain ? '' : draft.portions}
            onChange={() => {
              verified.current!.checked = false
            }}
          />
        </label>
        <h3>Ingredientes</h3>
        <p>Indica las cantidades totales de todas las porciones, incluidos los acompañamientos.</p>
        {rows.map((row, i) => (
          <div className="meal-ingredient" key={row.key}>
            <select
              name="ingredient"
              aria-label={`Ingrediente ${i + 1}`}
              value={row.ingredient}
              onChange={(e) => {
                const ingredient = e.target.value
                const unit = recipeAmounts({ ingredients: [ingredient] }, 1)[0].unit
                changeRows(
                  rows.map((r) => (r === row ? { ...r, ingredient, unit, quantity: '' } : r)),
                )
              }}
            >
              <option value="" disabled>
                Elige un ingrediente
              </option>
              {row.ingredient && !options.includes(row.ingredient) && (
                <option>{row.ingredient}</option>
              )}
              {options.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            <input
              inputMode="decimal"
              placeholder="Cantidad"
              value={row.quantity}
              aria-label={`Cantidad de ${row.ingredient || 'ingrediente ' + (i + 1)} en ${row.unit}`}
              onChange={(e) =>
                changeRows(rows.map((r) => (r === row ? { ...r, quantity: e.target.value } : r)))
              }
            />
            <span>{row.unit}</span>
            <button
              className="icon"
              type="button"
              aria-label={`Quitar ${row.ingredient || 'ingrediente ' + (i + 1)}`}
              onClick={() =>
                changeRows(
                  rows.filter((r) => r !== row),
                  i,
                )
              }
            >
              <X aria-hidden="true" size={18} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="large secondary"
          onClick={() =>
            changeRows(
              [...rows, { key: nextKey.current++, ingredient: '', quantity: '', unit: 'g' }],
              rows.length,
            )
          }
        >
          Agregar ingrediente <Plus aria-hidden="true" />
        </button>
        <label>
          Kcal estimadas de toda la comida
          <input name="kcal" inputMode="decimal" defaultValue={draft.estimatedKcal} />
        </label>
        <label className="questionnaire-option">
          <input ref={verified} type="checkbox" />
          Revisé la porción, los ingredientes y los acompañamientos.
        </label>
        {!editing && (
          <>
            <details>
              <summary>Referencia diaria para la consulta (opcional)</summary>
              <p>Solo se compara en adultos. La consulta no guarda datos.</p>
              <label>
                Referencia diaria en kcal
                <input
                  name="reference"
                  inputMode="decimal"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      inspect(true)
                    }
                  }}
                />
              </label>
              <label className="questionnaire-option">
                <input ref={previous} type="checkbox" name="previous" />
                Ya registré todo lo que comí antes de este turno.
              </label>
            </details>
            <button type="button" className="large secondary" onClick={() => inspect(true)}>
              Consultar sin guardar
            </button>
          </>
        )}
        {step === 'form' && feedback}
        <button type="submit" className="large primary">
          Revisar comida <ArrowRight aria-hidden="true" />
        </button>
        {editing && (
          <button
            type="button"
            className="large secondary"
            disabled={!connected && !saveOffline}
            onClick={() => {
              setMessage(undefined)
              setReviewedWith(food)
              setStep('delete')
            }}
          >
            Eliminar comida <Trash2 aria-hidden="true" size={20} />
          </button>
        )}
      </form>
      {step !== 'form' && (
        <div className="meal-editor" aria-busy={busy}>
          <h3 ref={summary} tabIndex={-1}>
            {shown.title}
          </h3>
          <p className="eyebrow">
            {shown.slot} · {label(shown.date)}
          </p>
          {step === 'delete' ? (
            <p>
              ¿Quieres eliminar este registro del diario? Se actualizará el total del día. El menú
              se conservará.
            </p>
          ) : (
            <>
              <p>
                {format(shown.portions!)} {shown.portions === 1 ? 'porción' : 'porciones'}
              </p>
              {shown.ingredients.map((item, i) => (
                <div key={i} className="row">
                  <span>{item.ingredient}</span>
                  <strong>
                    {format(item.quantity)} {item.unit}
                  </strong>
                </div>
              ))}
              <p>
                Comida · <strong>{format(shown.estimatedKcal!)} kcal estimadas</strong>
              </p>
              <p>
                Total estimado del día al confirmar ·{' '}
                <strong>{format(step.projectedKcal!)} kcal</strong>
              </p>
            </>
          )}
          {feedback}
          <button
            type="button"
            className="large secondary"
            disabled={busy}
            onClick={() => {
              setMessage(undefined)
              setStep('form')
            }}
          >
            {step === 'delete' ? 'Cancelar' : 'Volver a editar'}
          </button>
          <button type="button" className="large primary" disabled={busy || !!hold} onClick={save}>
            {busy
              ? 'Actualizando…'
              : step === 'delete'
                ? 'Confirmar eliminación'
                : editing
                  ? 'Confirmar cambios'
                  : 'Confirmar comida'}
            {step === 'delete' ? <Trash2 aria-hidden="true" /> : <Check aria-hidden="true" />}
          </button>
        </div>
      )}
    </Modal>
  )
}
