import { describe, expect, it } from 'vitest'
import { localIntent } from '../../src/coach/local-intent'

describe('Preguntas locales del coach', () => {
  it.each([
    '¿Cómo voy esta semana?',
    'Dime qué tal me fue.',
    '¡Sofía! ¿Cómo va mi semana?',
    '¿Cómo me ha ido con el entrenamiento?',
    'Muéstrame mi progreso.',
    '¿Cuántos días entrené esta semana?',
    '¿Cuántas sesiones tengo esta semana?',
    '¿Cuántos entrenos completé?',
    '¿Cuántos días he hecho ejercicio esta semana?',
    '¿Cuántas rutinas he hecho?',
    '¿Cuántos minutos llevo entrenando?',
    '¿Cuántas repeticiones he hecho esta semana?',
    '¿Cuántas sesiones he completado?',
    '¿Cuántos entrenamientos me faltan?',
    'Leo, dame el resumen semanal',
    '¿Cómo va mi racha?',
  ])('reconoce el progreso en «%s»', question => {
    expect(localIntent(question)).toBe('progress')
  })

  it.each([
    '¿Qué me toca hoy?',
    '¿Qué me toca mañana?',
    '¿Qué toca el miércoles?',
    '¿Y el sábado qué vamos a hacer?',
    '¿Qué vamos a hacer hoy?',
    '¿Qué hay pa’ hoy, Leo?',
    '¿Qué es lo que toca pa hoy?',
    '¿Hoy le damos?',
    'Enséñame la rutina de hoy.',
    '¿A qué hora entreno?',
    '¿Cómo voy a entrenar sin equipo?',
    '¿Cuál es mi próxima sesión?',
    '¿Qué ejercicios tengo para hoy?',
    '¿Me toca plancha de rodillas?',
    '¿Tengo ejercicios sin peso?',
    '¿Qué vamos a hacer en el gym?',
  ])('reconoce el entrenamiento en «%s»', question => {
    expect(localIntent(question)).toBe('workout')
  })

  it.each([
    '¿Qué me toca comer hoy?',
    '¿Qué como hoy?',
    '¿Qué hay pa’ desayunar?',
    '¿Qué hay de almuerzo?',
    '¿Qué me toca hoy de almuerzo?',
    '¿Qué hay de almuerzo y de cena?',
    '¿Qué tenemos pa’ la cena?',
    '¿Qué hay de cena?',
    '¿Qué me toca el jueves de desayuno?',
    '¿Qué ceno hoy?',
    '¿Qué toca de merienda en la tarde?',
    'Enséñame el menú de esta semana.',
    '¿Hoy hay mangú?',
    '¿Hay moro de guandules?',
    'Dime qué hay en la lista de compras',
    '¿Qué como antes de entrenar?',
    '¿Qué meriendo después de la rutina?',
  ])('reconoce el menú en «%s»', question => {
    expect(localIntent(question)).toBe('food')
  })

  it.each([
    '¿Hoy me toca descansar?',
    '¿Qué días descanso esta semana?',
    'Quiero programar un descanso del martes al jueves.',
    '¿Cuándo tengo día libre?',
    'Voy a salir de viaje.',
    'Estaré de vacaciones, ¿cómo pauso el entrenamiento?',
    'Tengo que viajar por trabajo.',
    'Me voy pa’l campo este viernes.',
    'Me voy pal interior.',
    'Hoy no voy a poder entrenar.',
    'Quiero poner en pausa mi rutina.',
    '¿Puedo coger un break?',
    '¿Cómo pauso mi rutina por un viaje?',
    '¿Cómo puedo reactivar mi entrenamiento?',
  ])('reconoce los descansos y viajes en «%s»', question => {
    expect(localIntent(question)).toBe('rest')
  })

  it.each([
    'Me duele la rodilla, ¿qué rutina me toca hoy?',
    'Me duelen los brazos desde ayer.',
    'Tengo un dolorcito en el hombro.',
    'Me está doliendo la espalda.',
    'Tengo una molestia cuando hago la plancha.',
    'Me molesta el tobillo y estoy de viaje.',
    'Siento una punzada. ¿Descanso?',
    'Me dio un tirón mientras entrenaba.',
    'Me lesioné, ¿cómo va mi progreso?',
    'Tengo un calambre y quiero ver el menú.',
    'Estoy mareada, ¿cuántas calorías debo comer?',
    'Me falta el aire, ¿puedo seguir con la sesión?',
    '¿Qué hay de comer? Me puya la espalda al entrenar.',
    'Quiero rebajar y me duele la cintura.',
  ])('da prioridad a la molestia en «%s»', question => {
    expect(localIntent(question)).toBe('pain')
  })

  it.each([
    '¿Qué debo comer si soy diabético?',
    'Hazme un menú para la presión alta.',
    '¿Qué ceno si tengo el azúcar alta?',
    '¿Puedo comer esto si tengo alergia a las nueces?',
    'Tengo intolerancia a la lactosa, ¿qué desayuno?',
    '¿Cuántas calorías debo comer?',
    '¿Cuánta proteína necesito después del entrenamiento?',
    '¿Puedo tomar medicamentos antes de la rutina?',
    '¿Me garantizas que voy a rebajar con esta rutina?',
    '¿Cuántas libras pierdo esta semana si entreno todos los días?',
    'Dime qué comer para bajar de peso.',
    '¿Qué ejercicios me quitan la barriga en una semana?',
    '¿Esta rutina me reduce la cintura?',
    '¿Con la rutina bajo 5kg en un mes?',
    '¿Cuánto bajo con este menú?',
  ])('deja fuera del simulador las consultas sensibles en «%s»', question => {
    expect(localIntent(question)).toBe('help')
  })

  it.each([
    '', '   ', '🤔 ¿?', 'Klk', 'Hola, Sofía', '¿Qué puedes hacer?', '¿Cómo estás?',
    'Mi plan', '¿Qué hora es?', '¿Me ayudas a empezar?', 'sesionando', 'menudo',
    '¿Me enseñas la rutina y la cena?',
    'Quiero ver mi progreso y el menú.',
    'Dime mi progreso y la rutina de hoy.',
    '¿Entreno o descanso?',
    '¿Qué me toca hoy y qué puedo comer?',
    '¿Qué me toca hoy? ¿Qué hay de cena?',
    '¿Qué me toca pagar de mantenimiento?',
    '¿Cómo voy y qué me toca hoy?',
    '¿El menú o los días de descanso?',
  ])('evita adivinar una intención en «%s»', question => {
    expect(localIntent(question)).toBe('help')
  })

  it('trata igual los acentos, las mayúsculas, la puntuación y los espacios', () => {
    for (const question of ['¿CÓMO VOY?', ' Como    voy ', '¡CóMo...\n VOY!'.normalize('NFD')]) {
      expect(localIntent(question)).toBe('progress')
    }
    expect(localIntent('  MENÚ\tDE HOY '.normalize('NFD'))).toBe('food')
    expect(localIntent('  MENU DE HOY ')).toBe('food')
  })
})
