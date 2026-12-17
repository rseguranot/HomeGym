import { useState } from 'react'
import { Utensils } from 'lucide-react'
import { dailyMeals, mealAlternatives } from '../domain/menu'

const prefs = { diet: 'Variada', allergies: ['Ninguna'] }
const catalog = dailyMeals(prefs, 'photo', 0)
  .slice(0, 3)
  .map((first) => [first, ...mealAlternatives(prefs, first)].map((dish) => dish.title))
const photos = [...catalog[0], ...catalog[1], ...catalog[2]]

/** La clave es el título del catálogo completo, no el índice tras aplicar alergias. */
export function DishPhoto({ title, className }: { title: string; className?: string }) {
  const [missing, setMissing] = useState('')
  const index = photos.indexOf(title)
  const src = '/media/plato-' + index + '.webp'
  return (
    <span
      className={className}
      aria-hidden="true"
      style={{ overflow: 'hidden', display: 'grid', placeItems: 'center' }}
    >
      {index < 0 || missing === src ? (
        <Utensils size={24} />
      ) : (
        <img
          key={src}
          alt=""
          src={src}
          onError={() => setMissing(src)}
          style={{ width: '100%', height: '100%', minWidth: 0, minHeight: 0, objectFit: 'cover' }}
        />
      )}
    </span>
  )
}
