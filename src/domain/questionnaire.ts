import { choices, durations, type Action, type Answers } from '../contracts'

export class PlannerError extends Error {}

const required = {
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
const labels: Record<keyof Answers, string> = {
  ...required,
  focusAreas: 'las zonas de interés',
  abilities: 'las capacidades',
  nextGoal: 'la próxima meta',
  homeObjects: 'los objetos disponibles en casa',
  extraMotivation: 'las otras formas de motivación',
  dislikedFoods: 'los alimentos que prefieres evitar',
  weightKg: 'el peso',
  heightCm: 'la estatura',
}

// Sugerencia inicial de la demo. El plan usa siempre los minutos elegidos.
export function recommendMinutes(answers: Partial<Answers>): number {
  const days = answers.days?.length ?? 0
  const frequency = days >= 5 ? 2 : days >= 3 ? 1 : 0
  if (answers.level === 'Avanzado') return [45, 30, 20][frequency]
  if (answers.level === 'Intermedio') return [30, 20, 15][frequency]
  return [20, 15, 10][frequency]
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

function validateOptional(answers: Partial<Answers>) {
  // Tener una cuerda en casa es compatible con «Sin equipo» y «Sin saltos».
  for (const field of ['focusAreas', 'abilities', 'homeObjects', 'extraMotivation'] as const) {
    const values = answers[field]
    if (values === undefined) continue
    const options: readonly string[] = field === 'extraMotivation' ? choices.motivation : choices[field]
    const maximum = field === 'extraMotivation' ? options.length - 1 : options.length
    if (!Array.isArray(values) || values.length > maximum || new Set(values).size !== values.length ||
        !Array.from(values).every(value => options.includes(value)) ||
        (field === 'extraMotivation' && values.some(value => value === answers.motivation))) {
      throw new PlannerError(`Revisa las opciones para ${labels[field]}.`)
    }
  }
  // menu.ts depende de PlannerError. La generación comprueba el catálogo de ingredientes.
  const foods = answers.dislikedFoods
  if (foods !== undefined && (!Array.isArray(foods) || new Set(foods).size !== foods.length ||
      !Array.from(foods).every(name => typeof name === 'string' && name.length > 0 && name.length <= 70 &&
        name.trim() === name && !/[\p{Cc}\p{Cf}]/u.test(name)))) {
    throw new PlannerError('Revisa los alimentos que prefieres evitar.')
  }
  const { nextGoal, weightKg, heightCm, age } = answers
  if (nextGoal !== undefined && !choices.nextGoal.some(goal => goal === nextGoal)) {
    throw new PlannerError('Selecciona una próxima meta válida.')
  }
  if (age === undefined || age < 18) {
    if (nextGoal === 'Definición muscular') {
      throw new PlannerError('Antes de los 18 años, elige una próxima meta de actividad o constancia.')
    }
    if (weightKg !== undefined || heightCm !== undefined) {
      throw new PlannerError('Los datos físicos opcionales son para perfiles de 18 años en adelante.')
    }
  }
  if (weightKg !== undefined && (!Number.isFinite(weightKg) || weightKg < 20 || weightKg > 500)) {
    throw new PlannerError('Revisa el peso en kilogramos.')
  }
  if (heightCm !== undefined && (!Number.isFinite(heightCm) || heightCm < 80 || heightCm > 250)) {
    throw new PlannerError('Revisa la estatura en centímetros.')
  }
}

function validate(answers: Partial<Answers>, complete: boolean) {
  for (const key of Object.keys(answers)) {
    if (!Object.prototype.hasOwnProperty.call(labels, key)) throw new PlannerError('Hay una respuesta desconocida.')
  }
  if (complete) {
    for (const field of Object.keys(required) as (keyof typeof required)[]) {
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
  validateOptional(answers)
}

export function saveAnswers(current: Partial<Answers>, changes: Partial<Answers>, step: number,
  clearMeasurement?: Extract<Action, { type: 'save' }>['clearMeasurement']) {
  if (!Number.isSafeInteger(step) || step < 0) throw new PlannerError('El paso del cuestionario no es válido.')
  const answers = { ...current, ...changes }
  if (clearMeasurement) {
    if (changes[clearMeasurement] !== undefined) throw new PlannerError('Una medida no se puede guardar y borrar a la vez.')
    delete answers[clearMeasurement]
  }
  if (changes.age !== undefined && changes.age < 18) {
    if (changes.goal === undefined && current.goal === 'Bajar de peso') delete answers.goal
    if (changes.nextGoal === undefined && current.nextGoal === 'Definición muscular') delete answers.nextGoal
    if (changes.weightKg === undefined) delete answers.weightKg
    if (changes.heightCm === undefined) delete answers.heightCm
  }
  if (changes.motivation !== undefined && changes.extraMotivation === undefined &&
      current.extraMotivation?.includes(changes.motivation)) {
    answers.extraMotivation = current.extraMotivation.filter(value => value !== changes.motivation)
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
