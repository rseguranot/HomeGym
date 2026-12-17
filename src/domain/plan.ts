import type { Answers, choices, Day, Plan, Workout } from '../contracts'
import { dailyMeals, foodGroups } from './menu'
import { PlannerError, validateAnswers } from './questionnaire'

function localDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function weekOf(today: Date) {
  // Usar días del calendario local también cuando cambia el horario de verano.
  const monday = today.getDate() - (today.getDay() + 6) % 7
  return Array.from({ length: 7 }, (_, index) =>
    localDate(new Date(today.getFullYear(), today.getMonth(), monday + index, 12)),
  )
}

const equipmentExercises: Record<string, string[]> = {
  Mancuernas: ['Remo con mancuernas', 'Curl de bíceps de pie con mancuernas'],
  Bandas: ['Remo con banda elástica', 'Pasos laterales con banda elástica'],
  Máquinas: ['Remo en máquina', 'Prensa de piernas en máquina'],
}

type Priority = typeof choices.focusAreas[number] | typeof choices.abilities[number]

// Orden de preferencia dentro del catálogo de E3. El equipo y las limitaciones
// filtran los candidatos antes de elegir. Un objeto de la casa nunca habilita una carga.
const preferred: Record<Priority, string[]> = {
  Abdomen: ['Elevación alterna de rodillas', 'Flexión en la pared'],
  Cintura: ['Pasos laterales', 'Elevación alterna de rodillas'],
  Pecho: ['Flexión en la pared'],
  Brazos: ['Curl de bíceps de pie con mancuernas', 'Flexión en la pared', 'Remo con banda elástica'],
  Piernas: ['Prensa de piernas en máquina', 'Media sentadilla', 'Elevación de talones'],
  Espalda: ['Remo con banda elástica', 'Remo con mancuernas', 'Remo en máquina', 'Bisagra de cadera'],
  Glúteos: ['Puente de glúteos en el piso', 'Pasos laterales con banda elástica', 'Bisagra de cadera', 'Media sentadilla'],
  'Mejorar resistencia': ['Pasos laterales', 'Elevación alterna de rodillas'],
  'Cargar objetos': ['Bisagra de cadera', 'Media sentadilla', 'Remo con mancuernas'],
  'Mejorar movilidad': ['Elevación alterna de rodillas', 'Bisagra de cadera', 'Pasos laterales'],
}

function prioritize(answers: Answers, sequence: number, movements: string[]) {
  const goals = [...(answers.focusAreas ?? []), ...(answers.abilities ?? [])] as Priority[]
  const allowed = new Set([
    ...movements,
    ...answers.equipment.flatMap(item => equipmentExercises[item] ?? []),
  ])
  // Alternar el primer objetivo evita dejar siempre los últimos fuera de una sesión corta.
  const start = goals.length ? sequence % goals.length : 0
  const order = [...goals.slice(start), ...goals.slice(0, start)]
  const selected = new Set<string>()
  function chooseByGoal() {
    for (const goal of order) {
      const name = preferred[goal].find(item => allowed.has(item) && !selected.has(item))
      if (name) selected.add(name)
    }
  }
  chooseByGoal()
  // Incluir el equipo disponible antes de asignar un segundo ejercicio a cada prioridad.
  for (const item of answers.equipment) {
    const variants = equipmentExercises[item]
    if (variants && !variants.some(name => selected.has(name))) {
      selected.add(variants[sequence % variants.length])
    }
  }
  chooseByGoal()
  return [...selected]
}

function floorVariants({ focusAreas, limitations, level, goal }: Answers) {
  const waist = focusAreas?.includes('Cintura')
  if ((!waist && !focusAreas?.includes('Abdomen')) || limitations.includes('Sin ejercicios de piso')) return []

  const cardio = goal === 'Mejorar resistencia' || goal === 'Bajar de peso'
  if (level === 'Principiante') {
    return cardio || waist
      ? ['Abdominal corto', 'Plancha de rodillas']
      : ['Plancha de rodillas', 'Abdominal corto']
  }
  if (level === 'Intermedio') {
    return cardio || waist
      ? ['Bicicleta abdominal', 'Plancha frontal', 'Abdominal corto', 'Plancha de rodillas']
      : ['Plancha frontal', 'Abdominal corto', 'Bicicleta abdominal', 'Plancha de rodillas']
  }
  if (cardio) {
    const options = ['Bicicleta abdominal', 'Plancha frontal', 'Giro ruso sin peso', 'Elevación de piernas']
    if (!limitations.includes('Sin saltos')) options.unshift('Escalador de montaña')
    return options
  }
  return waist
    ? ['Giro ruso sin peso', 'Bicicleta abdominal', 'Plancha frontal', 'Elevación de piernas']
    : ['Plancha frontal', 'Elevación de piernas', 'Giro ruso sin peso', 'Bicicleta abdominal']
}

function spaceFloorWork(standing: string[], variant: string, answers: Answers) {
  // E3 repite el circuito por minutos, descontando la entrada y la vuelta a la calma.
  // Espaciar una sola variante con rondas completas de los demás movimientos.
  const maximum = answers.level === 'Principiante' ? 2 : 3
  const interval = Math.ceil((answers.minutes - 1) / maximum)
  const circuit = [...standing]
  while (circuit.length + 1 < interval) circuit.push(...standing)
  circuit.splice(1, 0, variant)
  return circuit
}

function workout(answers: Answers, dayId: string, sequence: number, floor: string | undefined): Workout {
  const cardio = answers.goal === 'Mejorar resistencia' || answers.goal === 'Bajar de peso' ||
    (answers.abilities?.includes('Mejorar resistencia') && sequence % 2 === 0)
  const title = cardio
    ? ['Resistencia y ritmo', 'Cardio de cuerpo completo', 'Coordinación y ritmo']
    : ['Fuerza de cuerpo completo', 'Piernas y estabilidad', 'Fuerza y postura']
  const movements = ['Media sentadilla', 'Flexión en la pared', 'Elevación de talones',
    'Pasos laterales', 'Bisagra de cadera', 'Elevación alterna de rodillas']
  const coreFocus = answers.focusAreas?.some(area => area === 'Abdomen' || area === 'Cintura')
  if (!coreFocus && !answers.limitations.includes('Sin ejercicios de piso')) movements.push('Puente de glúteos en el piso')
  if (cardio && answers.level !== 'Principiante' && !answers.limitations.includes('Sin saltos')) {
    movements.push('Saltos laterales')
  }
  const priority = prioritize(answers, sequence, movements)
  const count = answers.minutes <= 15 ? 3 : answers.minutes <= 30 ? 5 : 7
  const start = sequence * 2 % movements.length
  const circuit = [...movements.slice(start), ...movements.slice(0, start)]
  const selected = [...new Set([...priority, ...circuit])].slice(0, count)
  const exercises = floor ? spaceFloorWork(selected, floor, answers) : selected
  return {
    id: `${dayId}-w`,
    title: title[sequence % title.length]!,
    time: answers.time,
    minutes: answers.minutes,
    exercises: [cardio ? 'Marcha en el sitio' : 'Movilidad de hombros', ...exercises, 'Vuelta a la calma'],
  }
}

const conjunction = typeof Intl !== 'undefined' && typeof Intl.ListFormat === 'function'
  ? new Intl.ListFormat('es-DO')
  : undefined

function formatList(items: string[]) {
  if (conjunction) return conjunction.format(items)
  if (items.length < 2) return items[0] ?? ''

  const last = items[items.length - 1]
  // La conjunción cambia a «e» ante el sonido i, salvo en diptongos como «hie».
  const join = /^(?:[ií]|h[ií](?![aeiouáéíóúü]))/i.test(last) ? ' e ' : ' y '
  return items.slice(0, -1).join(', ') + join + last
}

const list = (items: string[]) => formatList(items.map(item => item.toLowerCase()))
const areas: Record<typeof choices.focusAreas[number], string> = {
  Abdomen: 'el abdomen', Cintura: 'la cintura', Pecho: 'el pecho', Brazos: 'los brazos',
  Piernas: 'las piernas', Espalda: 'la espalda', Glúteos: 'los glúteos',
}
const nextGoals: Record<typeof choices.nextGoal[number], string> = {
  'Ganar fuerza': 'ganar fuerza',
  'Definición muscular': 'la definición muscular',
  'Mantener el progreso': 'mantener el progreso que logres',
  'Mejorar resistencia': 'mejorar la resistencia',
}
const abilities: Record<typeof choices.abilities[number], string> = {
  'Mejorar resistencia': 'mejorar la resistencia',
  'Cargar objetos': 'cargar objetos',
  'Mejorar movilidad': 'mejorar la movilidad',
}
const motivation: Record<typeof choices.motivation[number], string> = {
  'Rétame': 'proponerte retos cortos',
  'Dame ánimo': 'darte ánimo',
  'Explícame por qué': 'explicarte para qué sirve cada ejercicio',
}

function phrases(values: string[], descriptions: Record<string, string>) {
  return formatList(values.map(item => descriptions[item]))
}

function explain(answers: Answers) {
  const count = answers.days.length
  const sessions = count === 1 ? 'una sesión' : `${count} sesiones`
  const place = answers.location === 'Casa' ? 'en casa' : 'en el gimnasio'
  const equipment = answers.equipment.includes('Sin equipo')
    ? 'sin equipo'
    : `con ${list(answers.equipment)}`
  const focus = answers.age < 18 ? 'ganar constancia' : answers.goal.toLowerCase()
  const limits = answers.limitations.includes('Sin restricciones')
    ? ''
    : `, ${list(answers.limitations)}`
  const parts = [`Para ${focus}, preparé ${sessions} de ${answers.minutes} minutos ${place} ${equipment}${limits}.`]
  if (answers.focusAreas?.length) parts.push(`Trabajaremos especialmente ${phrases(answers.focusAreas, areas)}.`)
  if (answers.abilities?.length) parts.push(`Practicaremos movimientos para ${phrases(answers.abilities, abilities)}.`)
  if (answers.nextGoal) parts.push(`En la próxima etapa nos enfocaremos en ${phrases([answers.nextGoal], nextGoals)}.`)
  if (answers.homeObjects?.length) {
    parts.push(`La rutina no requiere los objetos que tienes en casa (${list(answers.homeObjects)}).`)
  }
  const styles = [answers.motivation, ...(answers.extraMotivation ?? [])]
  parts.push(`Voy a ${phrases(styles, motivation)}.`)
  parts.push(`El menú sigue tu alimentación ${answers.diet.toLowerCase()}.`)
  return parts.join(' ')
}

export function generatePlan(profileId: string, answers: Answers, revision: number, today = new Date()): Plan {
  validateAnswers(answers)
  if (answers.dislikedFoods?.length) {
    const ingredients = new Set(Object.values(foodGroups()).flat())
    if (answers.dislikedFoods.some(name => !ingredients.has(name))) {
      throw new PlannerError('Selecciona los alimentos que prefieres evitar de la lista disponible.')
    }
  }
  const dates = weekOf(today)
  const variants = floorVariants(answers)
  let sequence = 0
  let lastFloor = -Infinity
  let variant = 0
  const days = dates.map((date, index): Day => {
    const id = `${profileId}-${date}`
    const day: Day = { date, meals: dailyMeals(answers, id, index) }
    if (answers.days.includes(index)) {
      // Pedir abdomen y cintura a la vez no duplica los bloques de piso.
      let floor
      if (variants.length && index - lastFloor > 1) {
        floor = variants[variant % variants.length]
        lastFloor = index
        variant++
      }
      day.workout = workout(answers, id, sequence++, floor)
    }
    return day
  })
  return { profileId, monday: dates[0]!, revision, days, reason: explain(answers) }
}
