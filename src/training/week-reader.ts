const latinSpanish = /^es(?:[-_]Latn)?[-_](419|AR|BO|CL|CO|CR|CU|DO|EC|GT|HN|MX|NI|PA|PE|PR|PY|SV|US|UY|VE)(?:[-_]|$)/i
const startTimeoutMs = 12_000
const idleGraceMs = 2_000
let active: SpeechSynthesisUtterance | undefined

function prepare(text: string) {
  const speech = globalThis.speechSynthesis
  const Utterance = globalThis.SpeechSynthesisUtterance
  if (!text.trim() || globalThis.navigator?.userActivation?.isActive === false ||
      active || !speech || !Utterance || typeof speech.cancel !== 'function' ||
      speech.speaking || speech.pending || speech.paused) return

  // Sin voz local explícita el navegador podría elegir un servicio en línea.
  const voices = speech.getVoices().filter(voice => voice.localService === true && /^es(?:[-_]|$)/i.test(voice.lang))
  const voice = voices.find(item => latinSpanish.test(item.lang)) ?? voices[0]
  if (!voice) return
  const message = new Utterance(text.trim())
  message.voice = voice
  message.lang = voice.lang
  return { speech, message }
}

/** Llamar directamente desde el gesto de lectura. Detenerla descarta los avisos posteriores. */
export function readWeek(text: string, onDone: () => void, onError: () => void): () => void {
  let request: ReturnType<typeof prepare>
  try { request = prepare(text) } catch { /* El dispositivo puede bloquear el acceso a la síntesis. */ }
  if (!request) {
    onError()
    return () => {}
  }

  const { speech, message } = request
  const deadline = performance.now() + startTimeoutMs
  let started = false
  let idleSince: number | undefined
  function release() {
    if (active !== message) return false
    active = undefined
    clearInterval(watch)
    message.onstart = message.onend = message.onerror = null
    return true
  }

  function stop() {
    if (!release()) return false
    // cancel() vacía la cola completa. Si ya hay otra locución esperando, respetarla.
    try {
      if (!speech.pending || (!started && !speech.speaking)) speech.cancel()
    } catch { /* La síntesis dejó de estar disponible. */ }
    return true
  }

  active = message
  const watch = setInterval(() => {
    const now = performance.now()
    if (speech.speaking) started = true
    if (!started) {
      if (now >= deadline && stop()) onError()
      return
    }
    // Algunos motores pierden el evento de fin al quedar inactivos.
    if (speech.speaking || speech.pending || speech.paused) idleSince = undefined
    else {
      idleSince ??= now
      if (now - idleSince >= idleGraceMs && release()) onDone()
    }
  }, 1_000)
  message.onstart = () => { if (active === message) started = true }
  message.onend = () => { if (release()) onDone() }
  message.onerror = () => { if (release()) onError() }
  try {
    speech.speak(message)
  } catch {
    if (release()) onError()
  }

  return stop
}
