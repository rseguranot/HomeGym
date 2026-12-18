type Options = {
  transcript: (text: string, id: string) => Promise<unknown>
  onUnavailable: (reason: string) => void
  lang?: string
}

// El DOM de TypeScript aún no declara la API de reconocimiento local.
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  processLocally?: boolean
  onstart: (() => void) | null
  onresult: ((event: { resultIndex: number; results: SpeechRecognitionResultList }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start(): void
  abort?(): void
  stop?(): void
}

type RecognitionConstructor = {
  new (): Recognition
  available?(options: { langs: string[]; processLocally: true }): Promise<string>
}

const latinSpanish = /^es-(419|AR|BO|CL|CO|CR|CU|DO|EC|GT|HN|MX|NI|PA|PE|PR|PY|SV|US|UY|VE)$/i
const unsupported = 'Este dispositivo no ofrece reconocimiento local en el idioma seleccionado.'
const interrupted = 'Se interrumpió la escucha local. Puedes usar los controles en pantalla.'
const activationTimeoutMs = 30_000
let stopPrevious: (() => void) | undefined

/** Crear con el entrenamiento. Llamar a start desde el gesto de escuchar y a release al cerrar. */
export function openLocalCommands({ transcript, onUnavailable, lang = 'es-MX' }: Options) {
  type Attempt = {
    recognition?: Recognition
    started: boolean
    timer?: ReturnType<typeof setTimeout>
    settle: (started: boolean) => void
  }
  let current: Attempt | undefined
  let released = false

  function visibility() {
    if (document.hidden) stop()
  }

  function finish(cancel: boolean) {
    if (!current) return
    const { recognition, timer, settle } = current
    current = undefined
    stopPrevious = undefined
    clearTimeout(timer)
    settle(false)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', stop)
    if (!recognition) return
    recognition.onstart = recognition.onresult = recognition.onerror = recognition.onend = null
    if (!cancel) return
    if (recognition.abort) {
      try {
        // Descartar el audio pendiente incluso si aún no hay un resultado final.
        return recognition.abort()
      } catch {
        // Si el motor rechaza abort, pedirle que deje de capturar igualmente.
      }
    }
    try {
      recognition.stop?.()
    } catch {
      // El motor puede haber terminado antes de recibir la cancelación.
    }
  }

  function stop() {
    if (!current) return false
    finish(true)
    return true
  }

  async function start(): Promise<boolean> {
    if (released) return false
    if (current) return current.started
    if (
      typeof window === 'undefined' || typeof document === 'undefined' || document.hidden ||
      globalThis.navigator?.userActivation?.isActive !== true
    ) {
      onUnavailable('Activa la escucha desde la pantalla de entrenamiento.')
      return false
    }
    const browser = window as Window & {
      SpeechRecognition?: RecognitionConstructor
      webkitSpeechRecognition?: RecognitionConstructor
    }
    const Engine = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
    if (!latinSpanish.test(lang) || typeof Engine?.available !== 'function') {
      onUnavailable(unsupported)
      return false
    }

    // Cada intento invalida también las consultas de disponibilidad de la sesión anterior.
    stopPrevious?.()
    let settle!: Attempt['settle']
    const ready = new Promise<boolean>(resolve => { settle = resolve })
    const attempt: Attempt = { started: false, settle }
    current = attempt
    stopPrevious = stop
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', stop)

    function fail(reason: string) {
      if (current === attempt) {
        stop()
        onUnavailable(reason)
      }
      return false
    }

    const LocalEngine = Engine
    const checkAvailability = Engine.available.bind(Engine)
    attempt.timer = setTimeout(() => fail('No se pudo iniciar la escucha local a tiempo. Puedes usar los controles en pantalla.'),
      activationTimeoutMs)
    void prepare()
    return ready.then(started => started && current === attempt)

    async function prepare() {
      try {
        initialize(await checkAvailability({ langs: [lang], processLocally: true }))
      } catch {
        fail('No se pudo activar la escucha local. Comprueba los permisos del micrófono.')
      }
    }

    function initialize(status: string) {
      if (current !== attempt) return
      if (document.hidden) return stop()
      if (status !== 'available') return fail(unsupported)

      const recognition = new LocalEngine()
      // Asignar una propiedad inexistente crearía un campo sin efecto en motores antiguos.
      if (typeof recognition.processLocally !== 'boolean') return fail(unsupported)
      if (typeof recognition.abort !== 'function' && typeof recognition.stop !== 'function') {
        return fail(unsupported)
      }
      recognition.lang = lang
      recognition.continuous = true
      recognition.interimResults = false
      recognition.processLocally = true
      if (recognition.processLocally !== true) return fail(unsupported)

      const session = crypto.getRandomValues(new Uint32Array(4)).join('-')
      const delivered = new Set<number>()
      recognition.onstart = () => {
        if (current !== attempt) return
        if (document.hidden) return stop()
        clearTimeout(attempt.timer)
        attempt.started = true
        attempt.settle(true)
      }
      recognition.onresult = ({ resultIndex, results }) => {
        if (!attempt.started) return
        for (let index = resultIndex; index < results.length; index++) {
          if (current !== attempt) return
          if (document.hidden) return stop()
          const result = results[index]
          if (result.isFinal !== true || delivered.has(index)) continue
          delivered.add(index)
          const text = result[0]?.transcript.trim()
          if (!text) continue
          try {
            void transcript(text, session + '-' + index).catch(() => fail(interrupted))
          } catch {
            fail(interrupted)
          }
        }
      }
      recognition.onerror = () => fail(interrupted)
      recognition.onend = () => {
        if (current !== attempt) return
        finish(false)
        onUnavailable('Terminó la escucha local. Puedes activarla de nuevo o usar los botones.')
      }
      attempt.recognition = recognition
      recognition.start()
    }
  }

  function release() {
    released = true
    stop()
  }

  return { start, stop, release }
}
