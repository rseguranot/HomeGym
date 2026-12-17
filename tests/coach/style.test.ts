import { expect, it } from 'vitest'
import { preferBrief } from '../../src/coach/style'

it.each(['Sé breve', 'Prefiero respuestas más cortas', 'En pocas palabras',
  'Solo hoy · Prefiero respuestas breves\nPrefiero explicaciones'])('acepta %s', text => {
  expect(preferBrief(text)).toBe(true)
})

it.each(['Me gustan los entrenamientos cortos', 'No quiero respuestas cortas',
  'Prefiero explicaciones\nSé breve', 'Una pausa breve', 'Prefiero el abdominal corto'])('evita confundir %s', text => {
  expect(preferBrief(text)).toBe(false)
})
