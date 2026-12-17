import { choices, weekdays, type Answers } from '../../contracts'

type Field = keyof Answers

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
} satisfies Record<Field, string>

export const steps = Object.keys(prompts) as Field[]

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
    case 'age':
    case 'time':
      return []
    case 'gender':
      return ['Masculino', 'Femenino']
    case 'days':
      return weekdays.map((_, day) => day)
    case 'minutes':
      return [10, 15, 20, 30, 45, 60]
    case 'goal':
      return choices.goal.filter(goal => goal !== 'Bajar de peso' || (answers.age ?? 0) >= 18)
    case 'equipment':
      return choices.equipment.filter(item => item !== 'Máquinas' ||
        (answers.location === 'Gimnasio' && !answers.equipment?.includes('Sin equipo')))
    default:
      return choices[field]
  }
}

// Al corregir una respuesta anterior, conservar solo las selecciones que sigan disponibles.
export function compatibleAnswers(answers: Partial<Answers>) {
  const next = { ...answers }
  if (next.goal && !optionsFor('goal', next).includes(next.goal)) delete next.goal
  if (next.equipment) {
    const options = optionsFor('equipment', next)
    const selected = next.equipment.filter(item => options.includes(item))
    if (!selected.length) delete next.equipment
    else if (selected.length !== next.equipment.length) next.equipment = selected
  }
  return next
}

export function selectOption(answers: Partial<Answers>, field: Field, value: string | number) {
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

export function validationError(field: Field, answers: Partial<Answers>): string | undefined {
  const value = answers[field]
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
