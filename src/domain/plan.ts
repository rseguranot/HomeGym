import type { Answers, Day, Plan, Workout } from '../contracts'
import { dailyMeals } from './menu'
import { validateAnswers } from './questionnaire'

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

function workout(answers: Answers, dayId: string, sequence: number): Workout {
  const cardio = answers.goal === 'Mejorar resistencia' || answers.goal === 'Bajar de peso'
  const title = cardio
    ? ['Resistencia y ritmo', 'Cardio de cuerpo completo', 'Coordinación y ritmo']
    : ['Fuerza de cuerpo completo', 'Piernas y estabilidad', 'Fuerza y postura']
  const movements = ['Media sentadilla', 'Flexión en la pared', 'Elevación de talones',
    'Pasos laterales', 'Bisagra de cadera', 'Elevación alterna de rodillas']
  if (!answers.limitations.includes('Sin ejercicios de piso')) movements.push('Puente de glúteos en el piso')
  if (cardio && answers.level !== 'Principiante' && !answers.limitations.includes('Sin saltos')) {
    movements.push('Saltos laterales')
  }
  const equipment = answers.equipment.flatMap(item => {
    const variants = equipmentExercises[item]
    return variants ? [variants[sequence % variants.length]!] : []
  })
  const count = answers.minutes <= 15 ? 3 : answers.minutes <= 30 ? 5 : 7
  const start = sequence * 2 % movements.length
  const circuit = [...movements.slice(start), ...movements.slice(0, start)]
  return {
    id: `${dayId}-w`,
    title: title[sequence % title.length]!,
    time: answers.time,
    minutes: answers.minutes,
    exercises: [cardio ? 'Marcha en el sitio' : 'Movilidad de hombros',
      ...equipment, ...circuit.slice(0, count - equipment.length), 'Vuelta a la calma'],
  }
}

function explain(answers: Answers) {
  const count = answers.days.length
  const sessions = count === 1 ? 'una sesión' : `${count} sesiones`
  const place = answers.location === 'Casa' ? 'en casa' : 'en el gimnasio'
  const equipment = answers.equipment.includes('Sin equipo')
    ? 'sin equipo'
    : `con ${answers.equipment.join(' y ').toLowerCase()}`
  const focus = answers.age < 18 ? 'ganar constancia' : answers.goal.toLowerCase()
  const limits = answers.limitations.includes('Sin restricciones')
    ? ''
    : `, ${answers.limitations.join(' y ').toLowerCase()}`
  return `Para ${focus}, preparé ${sessions} de ${answers.minutes} minutos ${place} ${equipment}${limits}. ` +
    `El menú sigue tu alimentación ${answers.diet.toLowerCase()}.`
}

export function generatePlan(profileId: string, answers: Answers, revision: number, today = new Date()): Plan {
  validateAnswers(answers)
  const dates = weekOf(today)
  let sequence = 0
  const days = dates.map((date, index): Day => {
    const id = `${profileId}-${date}`
    const day: Day = { date, meals: dailyMeals(answers, id, index) }
    if (answers.days.includes(index)) day.workout = workout(answers, id, sequence++)
    return day
  })
  return { profileId, monday: dates[0]!, revision, days, reason: explain(answers) }
}
