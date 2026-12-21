import { choices, durations, weekdays, type Answers } from '../../contracts'

export const prompts = {
  age: '¿Cuántos años tiene el perfil de prueba?',
  gender: '¿Cuál es el género del perfil?',
  goal: '¿Cuál es tu objetivo principal?',
  level: '¿Qué experiencia tienes entrenando?',
  days: '¿Qué días quieres entrenar?',
  time: '¿A qué hora quieres entrenar?',
  minutes: '¿Cuánto tiempo tienes para cada sesión?',
  location: '¿Dónde vas a entrenar?',
  equipment: '¿Con qué equipo cuentas?',
  limitations: '¿Qué restricciones de movimiento debo tener en cuenta?',
  diet: '¿Qué tipo de alimentación prefieres?',
  allergies: '¿Qué alergias alimentarias debo tener en cuenta?',
  motivation: 'Cuando te cuesta seguir, ¿prefieres que te rete, que te anime o que te explique para qué sirve el ejercicio?',
  focusAreas: '¿Qué zonas quieres trabajar?',
  abilities: '¿Qué capacidades quieres mejorar?',
  nextGoal: '¿Cuál será tu próxima meta?',
  weightKg: '¿Cuánto pesas?',
  heightCm: '¿Cuál es tu estatura?',
  homeObjects: '¿Qué tienes en casa?',
  dislikedFoods: '¿Qué alimentos prefieres evitar?',
  extraMotivation: '¿Cómo más puedo motivarte?',
} satisfies Partial<Record<keyof Answers, string>>

export type Field = keyof typeof prompts
export const steps = Object.keys(prompts) as Field[]

// Los índices persistidos de las primeras 13 preguntas permanecen estables.
export function route(age?: number): Field[] {
  return stepsByScreen.filter(field => (age ?? 18) >= 18 || (field !== 'weightKg' && field !== 'heightCm'))
}
const stepsByScreen: Field[] = [
  'age','gender','goal','focusAreas','abilities','nextGoal','level','weightKg','heightCm',
  'days','time','minutes','location','equipment','homeObjects','limitations','diet','allergies',
  'dislikedFoods','motivation','extraMotivation',
]
export const optional = (field: Field) => steps.indexOf(field) >= 13

const exclusive = {
  equipment: 'Sin equipo',
  limitations: 'Sin restricciones',
  allergies: 'Ninguna',
} as const

export function isMultiple(field: Field) {
  return field === 'days' || field === 'equipment' || field === 'limitations' || field === 'allergies'
}

export function optionsFor(field: Field, answers: Partial<Answers>): readonly (string | number)[] {
  switch (field) {
    case 'weightKg':
    case 'heightCm':
    case 'dislikedFoods':
    case 'extraMotivation':
    case 'age':
    case 'time':
      return []
    case 'gender':
      return ['Masculino', 'Femenino']
    case 'days':
      return weekdays.map((_, day) => day)
    case 'minutes':
      return durations
    case 'goal':
      return choices.goal.filter(goal => goal !== 'Bajar de peso' || (answers.age ?? 0) >= 18)
    case 'nextGoal':
      return choices.nextGoal.filter(goal => goal !== 'Definición muscular' || (answers.age ?? 0) >= 18)
    case 'extraMotivation':
      return choices.motivation.filter(style => style !== answers.motivation)
    case 'equipment':
      return choices.equipment.filter(item => item !== 'Máquinas' ||
        (answers.location === 'Gimnasio' && !answers.equipment?.includes('Sin equipo')))
    default:
      return choices[field]
  }
}

const additionalStyles: Record<string, string> = {
  'Rétame': 'Que me retes',
  'Dame ánimo': 'Que me des ánimo',
  'Explícame por qué': 'Que me expliques por qué',
}

export function optionLabel(field: Field, option: string | number) {
  if (field === 'days') return weekdays[Number(option)]
  if (field === 'minutes') return `${option} min`
  if (field === 'extraMotivation') return additionalStyles[String(option)]
  return option === 'Mancuernas' ? 'Pesas de mano (mancuernas)' : String(option)
}

// Al corregir una respuesta anterior, conservar solo las selecciones que sigan disponibles.
export function compatibleAnswers(answers: Partial<Answers>) {
  const next = { ...answers }
  if (next.goal && !optionsFor('goal', next).includes(next.goal)) delete next.goal
  if ((next.age ?? 0) < 18) {
    delete next.weightKg
    delete next.heightCm
    if (next.nextGoal === 'Definición muscular') delete next.nextGoal
  }
  if (next.equipment) {
    const options = optionsFor('equipment', next)
    const selected = next.equipment.filter(item => options.includes(item))
    if (!selected.length) delete next.equipment
    else if (selected.length !== next.equipment.length) next.equipment = selected
  }
  return next
}

export function selectOption(answers: Partial<Answers>, field: Field, value: string | number) {
  if (field === 'motivation' && answers.extraMotivation?.includes(String(value))) {
    return toggleExtra({ ...answers, motivation: String(value) }, 'extraMotivation', String(value))
  }
  if (field === 'days') {
    const day = Number(value)
    const days = answers.days ?? []
    const selected = days.includes(day)
      ? days.filter(item => item !== day)
      : [...days, day].sort((a, b) => a - b)
    return { ...answers, days: selected }
  }
  if (field === 'equipment' || field === 'limitations' || field === 'allergies') {
    const item = String(value)
    const current = answers[field] ?? []
    const selected = current.filter(option => option !== item && option !== exclusive[field])
    if (!current.includes(item)) {
      if (item === exclusive[field]) return { ...answers, [field]: [item] }
      selected.push(item)
    }
    return { ...answers, [field]: selected }
  }
  return { ...answers, [field]: value }
}

export type ExtraList = 'focusAreas' | 'abilities' | 'homeObjects' | 'extraMotivation' | 'dislikedFoods'

export function toggleExtra(answers: Partial<Answers>, field: ExtraList, option: string) {
  const current = answers[field] ?? []
  const selected = current.includes(option)
    ? current.filter(item => item !== option)
    : [...current, option]
  return { ...answers, [field]: selected }
}

export function measurementError(field: 'weightKg' | 'heightCm', value?: number) {
  if (value === undefined) return
  if (field === 'heightCm') {
    if (!Number.isFinite(value) || value < 80 || value > 250) {
      return 'Ingresa una estatura entre 80 y 250 cm o deja el campo en blanco.'
    }
  } else if (!Number.isFinite(value) || value < 20 || value > 500) {
    return 'Revisa la unidad de peso. Ingresa entre 20 y 500 kg o su equivalente en libras, o deja el campo en blanco.'
  }
}

// Al salir o retroceder, conserva los campos opcionales válidos aunque falte la respuesta principal.
export function draftAnswers(initial: Partial<Answers>, answers: Partial<Answers>, field: Field) {
  const next = { ...answers }
  if (validationError(field, next)) delete next[field]
  for (const name of ['weightKg', 'heightCm'] as const) {
    if (measurementError(name, next[name])) delete next[name]
  }
  return compatibleAnswers({ ...initial, ...next })
}

export function validationError(field: Field, answers: Partial<Answers>): string | undefined {
  const value = answers[field]
  if (field === 'weightKg' || field === 'heightCm') return measurementError(field, answers[field])
  if (optional(field)) return
  if (field === 'age') {
    if (typeof value !== 'number' || !Number.isInteger(value) || value > 110) {
      return 'Ingresa una edad en años cumplidos, entre 15 y 110.'
    }
    if (value < 15) return 'Para usar HomeGym debes tener al menos 15 años.'
    return
  }
  if (field === 'time') {
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      return 'Elige una hora válida en formato HH:mm.'
    }
    return
  }
  const options = optionsFor(field, answers)
  if (isMultiple(field)) {
    if (!Array.isArray(value) || !value.length || !value.every(item => options.includes(item))) {
      return 'Selecciona al menos una opción para continuar.'
    }
  } else if (value === undefined || Array.isArray(value) || !options.includes(value)) {
    return 'Selecciona una opción para continuar.'
  }
}

export function isComplete(answers: Partial<Answers>): answers is Answers {
  return steps.every(field => !validationError(field, answers))
}
