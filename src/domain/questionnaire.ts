import { choices, type Answers } from '../contracts'

export class PlannerError extends Error {}

const durations = [10, 15, 20, 30, 45, 60]
const labels: Record<keyof Answers, string> = {
  age: 'la edad',
  gender: 'el género',
  goal: 'la meta',
  level: 'el nivel de experiencia',
  days: 'los días de entrenamiento',
  time: 'la hora de entrenamiento',
  minutes: 'la duración',
  location: 'el lugar',
  equipment: 'el equipo',
  limitations: 'las limitaciones',
  diet: 'la alimentación',
  allergies: 'las alergias',
  motivation: 'la motivación',
}

export function validateTime(time: string) {
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new PlannerError('Indica una hora válida entre 00:00 y 23:59.')
  }
}

function validSelection(values: string[], options: readonly [string, ...string[]]) {
  // La primera opción de cada grupo representa la ausencia de selecciones.
  return Array.isArray(values) && values.length > 0 &&
    new Set(values).size === values.length &&
    Array.from(values).every(value => options.includes(value)) &&
    (values.length === 1 || !values.includes(options[0]))
}

function validate(answers: Partial<Answers>, complete: boolean) {
  for (const key of Object.keys(answers)) {
    if (!Object.prototype.hasOwnProperty.call(labels, key)) throw new PlannerError('Hay una respuesta desconocida.')
  }
  if (complete) {
    for (const field of Object.keys(labels) as (keyof Answers)[]) {
      if (answers[field] === undefined) throw new PlannerError(`Falta completar ${labels[field]}.`)
    }
  }
  const { age, days, time, minutes, gender } = answers
  if (age !== undefined && (!Number.isInteger(age) || age < 15 || age > 110)) {
    throw new PlannerError('La edad debe estar entre 15 y 110 años cumplidos.')
  }
  if (days !== undefined && (!Array.isArray(days) || !days.length || days.length > 7 ||
      new Set(days).size !== days.length ||
      !Array.from(days).every(day => Number.isInteger(day) && day >= 0 && day <= 6))) {
    throw new PlannerError('Elige de uno a siete días distintos, de lunes a domingo.')
  }
  if (time !== undefined) validateTime(time)
  if (minutes !== undefined && !durations.includes(minutes)) {
    throw new PlannerError('Elige una duración de 10, 15, 20, 30, 45 o 60 minutos.')
  }
  if (gender !== undefined && gender !== 'Masculino' && gender !== 'Femenino') {
    throw new PlannerError('Selecciona el género del perfil de ejemplo.')
  }
  for (const field of ['equipment', 'limitations', 'allergies'] as const) {
    const values = answers[field]
    if (values !== undefined && !validSelection(values, choices[field])) {
      throw new PlannerError(`Revisa las opciones para ${labels[field]}.`)
    }
  }
  for (const field of ['goal', 'level', 'location', 'diet', 'motivation'] as const) {
    const options: readonly string[] = choices[field]
    const value = answers[field]
    if (value !== undefined && !options.includes(value)) {
      throw new PlannerError(`Selecciona una opción válida para ${labels[field]}.`)
    }
  }
  if (answers.goal === 'Bajar de peso' && (answers.age === undefined || answers.age < 18)) {
    throw new PlannerError('Para menores de 18 años elige una meta de actividad o constancia.')
  }
  if (answers.location !== 'Gimnasio' && answers.equipment?.includes('Máquinas')) {
    throw new PlannerError('Las máquinas solo están disponibles en el gimnasio.')
  }
}

export function saveAnswers(current: Partial<Answers>, changes: Partial<Answers>, step: number) {
  if (!Number.isSafeInteger(step) || step < 0) throw new PlannerError('El paso del cuestionario no es válido.')
  const answers = { ...current, ...changes }
  if (changes.age !== undefined && changes.age < 18 && !changes.goal && current.goal === 'Bajar de peso') {
    delete answers.goal
  }
  if (changes.location === 'Casa' && !changes.equipment && current.equipment?.includes('Máquinas')) {
    answers.equipment = current.equipment.filter(item => item !== 'Máquinas')
    if (!answers.equipment.length) delete answers.equipment
  }
  validate(answers, false)
  return answers
}

export function validateAnswers(answers: Answers) {
  validate(answers, true)
}
