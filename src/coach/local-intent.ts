import { foodGroups } from '../domain/menu'
import type { BodyPart } from '../progress'

type Intent = 'progress' | 'journal' | 'projection' | 'workout' | 'food' | 'diary' | 'shopping' | 'rest' | 'pain' | 'help'

const normalize = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const words = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const matches = (rules: RegExp[], text: string) => rules.some(rule => rule.test(text))

// Vocabulario local. Las expresiones se aplican sobre palabras completas sin tildes.
const discomfort = [
  /\b(dolor(?:es|citos?)?|duelen?|duelan?|dolian?|dolio|doliendo|a?dolorid[oa]s?)\b/,
  /\b(molestias?|molesticas?|molestan?|molestando|lesion(?:es|e|ad[oa])?|lastime|lastimad[oa])\b/,
  /\b(calambres?|tiron(?:es)?|jalon(?:es)?|pinchazos?|punzadas?|mareos?|maread[oa]|maree)\b/,
  /\b(me siento mal|me falta el aire|no puedo respirar|me lastima|me arde|me puya|malestar)\b/,
]

const unsupported = [
  /\b(dietas?|nutricion\w*|macros?|deficit|suplementos?|dosis|medicamentos?)\b/,
  /\b(diabet\w*|glucosa|insulina|hipertens\w*|presion alta|tension alta|colesterol|renal|gastritis|anemia|embaraz\w*)\b/,
  /\b(azucar alta|azucar baja|azucar en la sangre|higado graso|trigliceridos|lactancia|lactando)\b/,
  /\b(alerg\w*|intoleran\w*|celiac\w*|diagnostico|tratamiento|medic[oa]s?|clinic[oa])\b/,
  /\b(adelgaz\w*|rebaj\w*|engord\w*|kilos?|kilogramos?|libras?|lbs?|kg|grasa|imc|garantiz\w*|promet\w*)\b/,
  /\b(baj\w*|pierd\w*|perd\w*|reduc\w*|quit\w*|gan\w*) (?:\w+ ){0,3}(peso|barriga|panza|cintura|tallas?|chichos)\b/,
  /\b\d+(?:kg|lbs?|kilos?|libras?)\b/,
  /\b(cuanto bajo|cuanto voy a bajar|cuantos gramos|cuanta proteina|cuantos carbohidratos)\b/,
]

const progress = [
  /\b(progreso|avances?|resumen|balance semanal|constancia|racha|estadisticas|historial|resultados)\b/,
  /\b(como (?:voy|vamos)(?! a\b)|como me (?:ha ido|fue|va)|como va (?:mi|la) semana|que tal (?:voy|me fue))\b/,
  /\b(he avanzado|que (?:he hecho|he completado|logre)|he entrenado|entrene|entrenamos esta semana)\b/,
  /\b(cuanto llevo|cuantas veces fui al (?:gym|gimnasio)|cuantos dias (?:llevo|he entrenado|he hecho ejercicio))\b/,
  /\b(sesiones|rutinas|entrenos|entrenamientos|minutos|repeticiones|series) (?:\w+ ){0,3}(?:esta semana|semanales|completad[oa]s?|realizad[oa]s?|llevo|complete|hice|cumpli|he hecho|faltan|quedan|pendientes)\b/,
]

const metrics: [BodyPart | 'weight', RegExp][] = [
  // Al quitar tildes, «pese a» no debe añadir peso a una consulta sobre otra medida.
  ['weight', /\b(peso|pesajes?|pesaba|(?:cuanto|me) pese|pese(?! a\b)|he pesado)\b/],
  ['waist', /\bcintura\b/],
  ['abdomen', /\b(abdomen|abdominal)\b/],
  ['chest', /\bpecho\b/],
  ['arms', /\bbrazos?\b/],
  ['legs', /\bpiernas?\b/],
]
const measurements = /\b(medidas?|medicion(?:es)?)\b/

// «#» marca la métrica en una pregunta ya limpia de signos. Se exige que sea
// el tema de la consulta para distinguir «cómo van mis ejercicios de brazos».
const journalQueries = [
  /\b(?:como|que tal) (?:van?|andan?|estan?|voy (?:de|con)|me (?:va|ha ido|fue) con) #/,
  /\b(?:como|cuanto) (?:me |se )?(?:han? )?(?:cambi(?:ado|o|aron)|vari(?:ado|o|aron)|evolucion(?:ado|o|aron)|movido) #/,
  /# (?:han? )?(?:cambiado|variado|evolucionado|cambio|vario|evoluciono)\b/,
  /\b(?:historial|registros?|historia|evolucion|tendencia|progreso|resumen|cambios?|variacion|grafica|seguimiento|comparacion) (?:de|del|en) #/,
  /\b(?:muestrame|ensename|dime|ver|consultar|compara|comparar|cuales (?:son|eran|fueron)|cual (?:es|era|fue)) #/,
  /\b(?:que|cuant[oa]s?) # (?:me )?(?:registre|anote|guarde|tengo (?:registrad|anotad|guardad)[oa]s?|he registrado|he anotado)\b/,
  /\bque cambios (?:hay|hubo|he tenido) en #/,
  /\b(?:primer|primeras?|ultim[oa]s?) #|# (?:corporal(?:es)? )?(?:registrad[oa]s?|anotad[oa]s?|guardad[oa]s?|anterior(?:es)?|inicial(?:es)?|actual(?:es)?)\b/,
  /\bcuanto (?:media|midio|mide|miden|median) #/,
]

function journalQuery(text: string) {
  if (/\b(cuanto (?:pesaba|pese|he pesado)|cuando me pese)\b/.test(text)) return true
  if (!measurements.test(text) && !metrics.some(([, pattern]) => pattern.test(text))) return false
  let subject = text.replace(measurements, '#')
  for (const [, pattern] of metrics) subject = subject.replace(pattern, '#')
  return matches(journalQueries, subject.replace(/\b(?:mis?|el|la|los|las) (?=#)/g, ''))
}

const outsideJournal = [
  /\b(no|nunca|tampoco|sin|olvida|borra\w*|elimina\w*|corrige|corregir|edita\w*|modifica\w*|actualiza\w*|registrar?|guardar?)\b/,
  /\b(salud\w*|ideal\w*|normal\w*|debo|deberia\w*|recomiend\w*|objetivos?|metas?|predec\w*|predic\w*|proye\w*|estima\w*|pronostic\w*|para mi edad|para mi estatura)\b/,
  /\b(manana|proxim[oa]s?|futur[oa]s?|voy a|va a|van a|sera|seran|pesare|pesaria|cambiara\w*|si sigo|de aqui a|en (?:\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce) (?:dias?|semanas?|meses|mes|anos?))\b/,
  /\b(peso muerto|pesas?|mancuernas?|barra|press|levant\w*|carg\w*|repeticiones|series)\b/,
]

const food = [
  /\b(menus?|comidas?|alimentacion|platos?|recetas?|desayun[oa]s?|almuerzos?|meriendas?|cenas?|picadera|snacks?)\b/,
  /\b(comer|comere|comemos|desayunar|desayunamos|almorzar|almorzamos|merendar|meriendo|cenar|cenamos|ceno|cocinar|cocinamos)\b/,
  /\b(que como|que preparo|que cocino|que pico|mangu|habichuelas|guandules|viveres)\b/,
]

const foodEdits = [
  /\b(?:agreg|anad|apunt|marca|borr|elimin|quit|exclu[yi])\w*\b/,
  /\b(?:cambi|intercambi|modific|edit|corrig|corrij|correg|ajust|actualiz|adapt|ree?mplaz|sustitu[yi])\w*\b/,
]

function requestText(text: string) {
  return text
    .replace(/^(?:hola |buenas |buenos dias )?(?:(?:leo|sofia|coach) )?(?:por favor )?/, '')
    .replace(/^(?:dime|muestrame|ensename|recuerdame|quiero ver|puedes decirme|me puedes decir) /, '')
}

const shoppingIngredients = new Set(Object.values(foodGroups()).flat().map(normalize))

function shoppingIntent(text: string, original: string): 'shopping' | 'help' | undefined {
  if (!/\b(compras?|comprar|comprad[oa]s?|compre|compro)\b/.test(text) &&
      !(/\bfrescos?\b/.test(text) && /\bfalt\w*\b/.test(text))) return
  // Al limpiar signos y tildes se perderían las monedas y «papá» pasaría a «papa».
  if (/\p{Sc}|\bpapá(?!\p{L})/iu.test(original.normalize('NFC'))) return 'help'

  // Validar el mensaje entero antes de separar temas. Tras «comprar de» solo
  // cabe un ingrediente del catálogo, nunca un nombre de perfil ni otra fecha.
  const query = requestText(text)
  const request = query.includes('comprar de ') ? query : query.replace(/ (?:por favor|leo|sofia|coach)$/, '')
  if (/^(?:que hay en )?(?:mi |la )?(?:lista de compras|compra del super)(?: (?:de |para )?esta semana)?$/.test(request)) return 'shopping'
  const subject = request.replace(/ (?:para )?esta semana$/, '')
  if (/^que (?:productos )?frescos me faltan$/.test(subject)) return 'shopping'
  const buy = subject.match(/^que (?:me falta (?:por )?|tengo que |necesito )comprar(?: de (.+))?$/)
  return buy && (!buy[1] || shoppingIngredients.has(buy[1])) ? 'shopping' : 'help'
}

const meal = /\b(comidas?|alimentos?|platos?|desayunos?|almuerzos?|meriendas?|cenas?)\b/
const ate = /\b((?:me )?comi|desayune|almorce|merende|cene|consumi|he (?:comido|desayunado|almorzado|merendado|cenado|consumido))\b/
const calories = /\b(calorias?|kcal)\b/
const diaryDate = /\b(?:(?:de |del |el |este )?(?:hoy|ayer|anoche|anteayer|lunes|martes|miercoles|jueves|viernes|sabado|domingo)|(?:de |en |durante )?(?:esta semana|la semana (?:pasada|anterior)))\b/
const diaryQueries = [
  /^(?:que|cuanto|lo que) comi$/,
  /^(?:que|lo que) (?:comi|registre|tengo registrado) (?:en|de|como|para) (?:el |la |mi )?comida$/,
  /^(?:que|cuant[oa]s|cuales) (?:comida|calorias) (?:ya )?(?:comi|registre|(?:tengo|llevo) registrado)$/,
  /^(?:que|cuantas) calorias (?:comi|registre) (?:en|de|del) (?:el |la |mi )?comida$/,
  /^ya registre (?:mi |el |la )?comida$/,
  /^(?:mis? |las? |los? |el |cuantas? |cuantos? )?(?:comida|calorias) (?:registrado|que (?:registre|comi))$/,
  /^(?:que (?:hay|tengo|registre) en )?(?:mi |el |mis )?(?:diario|historial|registros?|resumen) de (?:mis )?comida(?: registrado)?$/,
]

function diaryIntent(text: string, original: string): 'diary' | 'help' | undefined {
  // «¿Qué ceno?» consulta el menú. «¿Qué cenó?» pregunta por otra persona.
  if (/\b(?:desayun|cen)ó(?!\p{L})/iu.test(original.normalize('NFC')) ||
      /\b(comio|almorzo|merendo|consumio|comieron|desayunaron|almorzaron|merendaron|cenaron)\b/.test(text) ||
      /\b(comiste|desayunaste|almorzaste|merendaste|cenaste|consumiste)\b/.test(text)) return 'help'
  const log = /\b(registr\w*|anot\w*|guard\w*|confirm\w*|consum\w*|diario|historial)\b/
  if (!ate.test(text) && !calories.test(text) && !(meal.test(text) && log.test(text))) return

  // Validar la consulta completa antes de separar temas. No abrir el diario
  // por una frase aislada dentro de una edición, otra petición o una consulta ajena.
  const query = requestText(text)
    .replace(/ (?:por favor|leo|sofia|coach)$/, '')
    .replace(diaryDate, '')
    .replace(/\b(merienda|merende|merendado) (?:(?:de|por) la (?:manana|tarde)|matutina|vespertina)\b/, '$1')
    .replace(ate, 'comi')
    .replace(/\b(registre|anote|guarde|confirme|he (?:registrado|anotado|guardado|confirmado))\b/, 'registre')
    .replace(/\b(registrad|anotad|guardad|confirmad|consumid)[oa]s?\b/, 'registrado')
    .replace(meal, 'comida')
    .replace(calories, 'calorias')
    .replace(/ +/g, ' ').trim()
  // Sin pregunta, «registre mi cena» también puede ser una orden de escritura.
  if (/^registre (?:mi |el |la )?comida$/.test(query)) return /[¿?]/.test(original) ? 'diary' : 'help'
  return matches(diaryQueries, query) ? 'diary' : 'help'
}

const rest = [
  /\b(descans\w*|reposo|dias? libres?|vacaciones|viajes?|viajo|viajar|viajando|viajare|fuera de la ciudad)\b/,
  /\b(?:me voy|salgo) (?:pa(?: l)?|pal|para el|al) (?:campo|interior)\b/,
  /\b(?:no (?:puedo|podre|voy a|voy a poder)|sin) entrenar\b/,
  /\b(no entrenare|parar (?:unos|dos|tres) dias|(?:coger|tomar|tomarme) un break)\b/,
  /\b(?:pausar|pauso|suspender|detener|reactivar|reactivo|retomar|retomo|poner en pausa) (?:mi |la |el |los )?(?:rutina|entrenamientos?|plan|semana)\b/,
]

const training = [
  /\b(rutinas?|entrenamientos?|entrenar|entrenos?|entrena|entrenamos|entrenare|entrenando)\b/,
  /\b(sesion(?:es)?|ejercicios?|gym|gimnasio|cardio|planchas?|sentadillas?)\b/,
]
const day = /\b(hoy|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/
const schedule = /\b(que (?:me |nos )?toca|que hago|que hacemos|que hay|que tengo|que tenemos|que (?:voy|vamos) a hacer|le damos)\b/

/** Solo las métricas explícitas de una consulta journal. Una lista vacía indica consulta general. */
export function journalMetrics(text: string): Array<BodyPart | 'weight'> {
  const query = words(normalize(text))
  // Cada patrón reúne los sinónimos de una sola métrica. Basta su primera aparición.
  return metrics
    .map(([metric, pattern]) => ({ metric, index: query.search(pattern) }))
    .filter(({ index }) => index !== -1)
    .sort((a, b) => a.index - b.index)
    .map(({ metric }) => metric)
}

/** Compatibilidad con consumidores que solo admiten una métrica o el resumen. */
export function journalMetric(text: string): 'weight' | BodyPart | 'all' {
  const found = journalMetrics(text)
  if (found.length !== 1) return 'all'
  // «Mediciones de peso» pide solo el peso. «Peso y medidas» pide el resumen.
  const query = words(normalize(text))
  if (found[0] === 'weight' && measurements.test(query) &&
      !/\b(?:medidas?|medicion(?:es)?) (?:de mi|de|del) peso\b/.test(query)) return 'all'
  return found[0]
}

function topic(text: string): Intent | undefined {
  const report = matches(progress, text)
  const menu = matches(food, text)
  const pause = matches(rest, text)
  if (journalQuery(text)) return menu || pause || matches(training, text) ? 'help' : 'journal'
  if ([report, menu, pause].filter(Boolean).length > 1) return 'help'
  // En «¿qué como después de entrenar?» la sesión solo indica el momento de la comida.
  if (menu) {
    const subject = text.replace(/\b(?:antes|despues) (?:de|del) (?:mi |la )?(?:entrenar|entrenamiento|rutina|sesion)\b/g, '')
    return matches(training, subject) ? 'help' : 'food'
  }
  if (report) return 'progress'
  if (pause) return 'rest'
  if (matches(training, text) || (day.test(text) && schedule.test(text)) ||
      /\bque (?:me |nos )?toca(?: hacer| ahora)?$/.test(text)) return 'workout'
}

/** Solo identifica el tema. La respuesta y cualquier cambio del plan quedan fuera del clasificador. */
export function localIntent(question: string): Intent {
  const normalized = normalize(question)
  const text = words(normalized)
  if (matches(discomfort, text)) return 'pain'
  if (matches(unsupported, text)) return 'help'
  const request = requestText(text).replace(/ (?:por favor|leo|sofia|coach)$/, '')
  if (/^(?:cuanto (?:pesare|voy a pesar)|cual sera mi peso|como (?:estara|va a estar|va) mi peso|(?:cual es )?(?:la )?proyeccion de mi peso) (?:en|de aqui a|dentro de|a) (?:3|6|tres|seis) meses$/.test(request))
    return 'projection'
  // Revisar la petición completa para que «dame la receta y cámbiala» no abra el menú.
  if (matches(foodEdits, text) && (meal.test(text) || matches(food, text))) return 'help'
  const shopping = shoppingIntent(text, question)
  if (shopping) return shopping
  const diary = diaryIntent(text, question)
  if (diary) return diary

  // Un saludo puede acompañar la pregunta. Dos peticiones distintas requieren aclaración.
  let intent: Intent | undefined
  for (const part of normalized.split(/[¿?;!¡]+|\b(?:y|o|tambien)\b/u)) {
    const current = topic(words(part))
    if (!current) continue
    if (intent && intent !== current) return 'help'
    intent = current
  }
  if (intent === 'journal' && matches(outsideJournal, text)) return 'help'
  return intent ?? 'help'
}
