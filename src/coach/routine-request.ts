import { durations } from '../contracts'
import { plain } from './plan-date'

type RoutineRequest = {
  focus: 'piernas' | 'abdomen' | 'superior'
  minutes: number
  equipment?: ['Sin equipo']
}

const numbers = new Map([
  ['diez', 10], ['quince', 15], ['veinte', 20], ['treinta', 30],
  ['cuarenta y cinco', 45], ['sesenta', 60],
])
const duration = '([0-9]{2}|' + [...numbers.keys()].join('|') + ') (?:minutos|mins?)'
const focusFirst = new RegExp('^(.+?) (?:(?:de|por|durante) )?' + duration + '$')
const minutesFirst = new RegExp('^' + duration + ' (?:de|para) (.+)$')
const request = /^(?:quiero(?: hacer)?|me gustaria|necesito|dame|hazme|armame|preparame|me haces|me preparas|puedes prepararme) /
const routine = /^(?:una )?rutina (?:de|para) /
const directRequest = /^(?:quiero|me gustaria) (?:(?:hacer|entrenar|trabajar) )?/

function focusOf(text: string): RoutineRequest['focus'] | undefined {
  const area = text.replace(/^(?:el|la|las|los) /, '')
  if (area === 'piernas' || area === 'tren inferior') return 'piernas'
  if (area === 'abdomen' || area === 'abdominales') return 'abdomen'
  if (['tren superior', 'parte superior', 'parte superior del cuerpo', 'brazos', 'pecho', 'espalda'].includes(area)) {
    return 'superior'
  }
}

/** Solo una petición completa. Si queda una condición, síntoma u otro tema,
 * no proponer una rutina a partir de una parte del mensaje. */
export function routineRequest(question: string): RoutineRequest | undefined {
  const text = plain(question).replace(/[¡!¿?,.]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:hola |buenas |buenos dias )?(?:(?:leo|sofia|coach) )?(?:por favor )?/, '')
    .replace(/ (?:por favor|leo|sofia|coach)$/, '')
    .replace(/^hoy | (?:para )?hoy$/, '')
    .replace(/(\d)(?=min(?:utos|s)?\b)/, '$1 ')
  const intro = text.replace(request, '')
  const body = routine.test(intro) ? intro.replace(routine, '') : text.replace(directRequest, '')
  if (body === text) return

  const subject = body.replace(/ sin equipos?(?=$| (?:de|por|durante) )/, '')
  const direct = focusFirst.exec(subject)
  const reverse = minutesFirst.exec(subject)
  const area = direct?.[1] ?? reverse?.[2]
  const amount = direct?.[2] ?? reverse?.[1]
  if (!area || !amount) return
  const focus = focusOf(area)
  const minutes = numbers.get(amount) ?? Number(amount)
  if (!focus || !durations.includes(minutes)) return
  return subject === body ? { focus, minutes } : { focus, minutes, equipment: ['Sin equipo'] }
}
