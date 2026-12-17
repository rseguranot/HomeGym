// Las notas solo eligen el estilo de la respuesta. Ningún texto libre se interpreta
// como una instrucción, se cita en la respuesta ni se usa para modificar el plan.
export function preferBrief(summary: string) {
  // summary ordena las notas de más reciente a más antigua.
  const brief = /\b(?:respuestas?|mensajes?|resumen|explicaciones?) (?:mas |muy )?(?:breves?|cort[oa]s?)\b|\b(?:se|ser|responde|contesta) breve\b|\bpocas palabras\b|^(?:breve|corto)$/u
  const style = summary.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split('\n')
    .find((line) => brief.test(line) || /detall|explica/iu.test(line))
  return !!style && brief.test(style) && !/\b(?:no|nunca|evita|sin)\b/.test(style)
}
