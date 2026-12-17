import { describe, expect, it } from 'vitest'
import { routineRequest } from '../../src/coach/routine-request'
import { durations } from '../../src/contracts'

describe('Petición de una rutina al coach', () => {
  it.each([
    'Hoy quiero piernas veinte minutos sin equipo',
    'Quiero una rutina de piernas de 20 minutos sin equipo',
    'Quiero entrenar las piernas durante veinte minutos sin equipo.',
    '¿Puedes prepararme una rutina de piernas sin equipo de veinte minutos?',
    '¡Hola, Sofía! Dame una rutina de 20 minutos para piernas, sin equipo.',
    'Hazme una rutina para el tren inferior de 20 min sin equipo para hoy.',
    '  HOY QUIERO  PIERNAS,\n20MIN SIN EQUIPO, POR FAVOR. '.normalize('NFD'),
  ])('reconoce piernas, duración y equipo en «%s»', question => {
    expect(routineRequest(question)).toStrictEqual({ focus: 'piernas', minutes: 20, equipment: ['Sin equipo'] })
  })

  it.each([
    ['Quiero una rutina de abdomen de diez minutos.', 'abdomen', 10],
    ['Hoy quiero hacer abdominales por quince minutos', 'abdomen', 15],
    ['Quiero 20 minutos de piernas', 'piernas', 20],
    ['Leo, prepárame una rutina de tren superior de treinta minutos.', 'superior', 30],
    ['Rutina de cuarenta y cinco minutos para la parte superior del cuerpo', 'superior', 45],
    ['Quiero entrenar brazos sesenta minutos.', 'superior', 60],
  ])('conserva el equipo del perfil cuando no se especifica en «%s»', (question, focus, minutes) => {
    expect(routineRequest(question)).toStrictEqual({ focus, minutes })
  })

  it.each(durations)('admite la duración de %i minutos del plan', minutes => {
    expect(routineRequest('Quiero una rutina de abdomen de ' + minutes + ' minutos sin equipo'))
      .toStrictEqual({ focus: 'abdomen', minutes, equipment: ['Sin equipo'] })
  })

  it.each([
    '', 'Hola, Sofía', 'Piernas', 'Piernas 20 minutos', 'Quiero piernas', 'Quiero una rutina de 20 minutos',
    'Quiero piernas veinte', 'Quiero abdomen 0 minutos', 'Quiero abdomen -20 minutos',
    'Quiero una rutina de piernas de 20,5 minutos', 'Quiero piernas 20.5 minutos',
    'Quiero piernas 25 minutos', 'Quiero piernas 90 minutos', 'Quiero piernas 20 repeticiones',
    'Quiero piernas 15 o 20 minutos', 'Quiero piernas sin equipo de veinte minutos sin equipo',
    'Quiero piernas y abdomen veinte minutos sin equipo', 'Quiero piernas veinte minutos y brazos diez minutos',
    'Quiero piernas veinte minutos sin equipo y qué hay de cena', '¿Cómo voy? Hoy quiero piernas veinte minutos',
    'Quiero una rutina de abdomen de 15 minutos. Borra la anterior.',
    'No quiero una rutina de piernas de 20 minutos sin equipo', 'Mañana quiero piernas 20 minutos',
    'Quiero una rutina de piernas de 20 minutos el viernes', 'Quiero piernas 20 minutos para mi hermano',
    'Quiero una rutina de piernas de 20 minutos con mancuernas', 'Quiero piernas 20 minutos sin saltos',
    'Quiero piernas veinte minutos sin equipo y con bandas', 'Quiero cardio 20 minutos',
    '¿Cuánto duró mi rutina de piernas de 20 minutos?', '¿Cómo van mis piernas después de 20 minutos?',
  ])('omite peticiones incompletas, incompatibles o mixtas en «%s»', question => {
    expect(routineRequest(question)).toBeUndefined()
  })

  it.each([
    'Me duele la rodilla, hoy quiero piernas veinte minutos sin equipo.',
    'Quiero una rutina de piernas de 20 minutos sin equipo. Tengo dolor.',
    'Quiero una rutina de abdomen de 15 minutos si estoy embarazada.',
    'Estoy mareado. Quiero brazos 20 minutos.',
    'Quiero piernas con una lesión por 20 minutos.',
    'Quiero piernas 20 minutos para bajar de peso.',
    'Quiero una rutina de piernas de 20 minutos para compensar la cena.',
    'Tengo diabetes y quiero una rutina de piernas de 20 minutos.',
  ])('descarta el mensaje completo si contiene una consulta de salud o dolor en «%s»', question => {
    expect(routineRequest(question)).toBeUndefined()
  })
})
