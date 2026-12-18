import { Check, Plus, ShoppingCart } from 'lucide-react'
import { DishPhoto } from './DishPhoto'
import './food-day.css'

type Props = {
  meals: readonly { id: string; title: string; slot: string; done: boolean; serving?: string }[]
  busy: boolean
  onMeal: (id: string) => void
  onAdd: () => void
  onShop: () => void
}

// Como en el boceto, abreviar las dos meriendas solo en la etiqueta visible.
const slotLabel = (slot: string) =>
  slot === 'Merienda de la mañana' || slot === 'Merienda de la tarde' ? 'Merienda' : slot

export function FoodDay({ meals, busy, onMeal, onAdd, onShop }: Props) {
  const next = meals.find((meal) => !meal.done)
  return (
    <>
      {next ? (
        <button
          type="button"
          className="food-next"
          disabled={busy}
          aria-label={`Próxima comida · ${next.slot} · ${next.title}`}
          onClick={() => onMeal(next.id)}
        >
          <DishPhoto title={next.title} className="food-next-photo" />
          <span className="food-next-heading">
            Próxima
            <br />
            comida
          </span>
          <strong>{slotLabel(next.slot)}</strong>
          <span className="food-next-title">{next.title}</span>
        </button>
      ) : (
        <div className="panel" role="status">
          {meals.length
            ? 'Ya registraste todas las comidas del día.'
            : 'No hay comidas previstas para este día.'}
        </div>
      )}

      <ol className="food-turns" role="list" aria-label="Comidas del día">
        {meals.map((meal) => (
          <li key={meal.id}>
            <button
              type="button"
              disabled={busy}
              aria-label={`${meal.slot} · ${meal.title} · ${meal.done ? 'Registrada' : 'Pendiente'}`}
              aria-description={meal.serving}
              aria-current={meal.id === next?.id ? 'step' : undefined}
              onClick={() => onMeal(meal.id)}
            >
              <DishPhoto title={meal.title} className="food-turn-photo" />
              <span>
                <b>{slotLabel(meal.slot)}</b>
                {meal.title}{meal.serving && ' · ' + meal.serving}
              </span>
              <span aria-hidden="true" className={meal.done ? 'food-check done' : 'food-check'}>
                {meal.done && <Check strokeWidth={4} />}
              </span>
            </button>
          </li>
        ))}
      </ol>

      <div className="food-day-actions">
        <button type="button" className="primary" disabled={busy} onClick={onAdd}>
          <Plus aria-hidden="true" /> Agregar comida
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={onShop}>
          <ShoppingCart aria-hidden="true" /> Compras
        </button>
      </div>
    </>
  )
}
