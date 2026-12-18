import { useState } from 'react'
import { Utensils } from 'lucide-react'

// Correspondencia fija con las láminas de scripts/media.mjs, independiente de filtros y rotación.
export const dishPhotos = new Map<string, number>([
  ['Huevos con tomate', 0],
  ['Quinua con manzana', 1],
  ['Yogur con durazno', 2],
  ['Arepa con palta', 3],
  ['Tostadas con nueces', 4],
  ['Arroz con pera y canela', 5],
  ['Tortilla de garbanzo', 6],
  ['Chía con mango', 40],
  ['Camote con frijoles', 8],
  ['Amaranto con papaya', 9],
  ['Manzana con nueces', 10],
  ['Piña con hierbabuena', 11],
  ['Bastones de zanahoria', 12],
  ['Batido de banana', 13],
  ['Uvas y mandarina', 14],
  ['Pepino con limón', 15],
  ['Papaya y semillas', 16],
  ['Durazno con arándanos', 17],
  ['Garbanzos crujientes', 18],
  ['Sandía con menta', 19],
  ['Pollo con arroz', 20],
  ['Guiso de lentejas', 21],
  ['Pasta con tomate', 22],
  ['Quinua con garbanzos', 23],
  ['Trucha con papas', 24],
  ['Tortilla de espinaca', 25],
  ['Arroz con frijoles', 26],
  ['Pimientos rellenos', 27],
  ['Sopa de zapallo y garbanzos', 28],
  ['Salteado de tofu', 29],
  ['Tacos de frijoles', 30],
  ['Ensalada de papa y arvejas', 31],
  ['Berenjena con lentejas', 32],
  ['Pera', 33],
  ['Mango', 34],
  ['Mangú con cebolla', 35],
  ['Casabe con aguacate', 36],
  ['Guineítos verdes con huevo', 37],
  ['Batata con aguacate', 38],
  ['Yuca con cebolla', 39],
  ['Yautía con tomate', 41],
  ['Harina de maíz con canela', 42],
  ['Avena con leche', 43],
  ['Yogur con mango', 44],
  ['Moro de guandules', 45],
  ['Pescado con yuca', 46],
  ['Arroz con habichuelas', 47],
  ['Berenjena guisada con arroz', 48],
  ['Crema de auyama con casabe', 49],
  ['Pollo guisado con yautía', 50],
  ['Manzana', 51],
  ['Lechosa', 52],
  ['Guineo maduro', 53],
  ['Mandarina', 54],
  ['Uvas', 55],
  ['Melón', 56],
  ['Naranja', 57],
  ['Guineítos verdes con habichuelas', 58],
  ['Batata con guandules', 59],
  ['Piña', 61],
  ['Sandía', 62],
  ['Avena con manzana', 60],
  ['Pan con nueces', 4],
])

export function DishPhoto({ title, className }: { title: string; className?: string }) {
  const [missing, setMissing] = useState('')
  const index = dishPhotos.get(title) ?? -1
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
