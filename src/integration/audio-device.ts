import { createMusic } from '../training/music'

type Music = ReturnType<typeof createMusic>

export type DeviceMusic = Music & {
  /** Motivo de silencio del dispositivo, independiente del volumen elegido. */
  readonly reason: string | null
  resume(): Promise<boolean>
  release(): Promise<void>
}

// El gesto de inicio ocurre antes de que openWorkout adquiera el bloqueo de la sesión.
// Un segundo toque no debe crear otro contexto ni poder cerrar el del primero.
let occupied = false
const closedReason = 'El audio del entrenamiento se cerró.'

/**
 * Llamar desde el gesto de inicio y pasar el resultado como music a openWorkout.
 * En Continuar, invocar resume() en el gesto, sin retrasar la orden de la sesión.
 * Llamar a release() tras close() o si falla la apertura del entrenamiento.
 */
export function openDeviceMusic(): DeviceMusic {
  let context: AudioContext | undefined
  let player: Music | undefined
  let volume = 0.5
  let reason: string | null = null
  let waiting: Parameters<Music['play']> | undefined
  let attempt = 0
  let closing: Promise<void> | undefined

  function stop() {
    waiting = undefined
    try {
      player?.stop()
    } catch {
      player = undefined
      reason = 'No se pudo detener la música correctamente.'
      void release()
    }
  }

  function release(): Promise<void> {
    if (closing) return closing
    const current = context
    const previous = player
    context = undefined
    player = undefined
    waiting = undefined
    reason ??= closedReason
    closing = (async () => {
      if (!current) return
      try {
        previous?.stop()
      } catch {
        // Aunque falle la fuente, cerrar el contexto completo.
      }
      try {
        if (current.state !== 'closed') await current.close()
      } catch {
        if (reason === closedReason) reason = 'El dispositivo no pudo cerrar el audio.'
        // Algunos motores pueden rechazar el cierre durante una interrupción.
        try {
          if (current.state === 'running') await current.suspend()
        } catch {
          // La fuente ya se detuvo. La sesión debe poder cerrarse igualmente.
        }
      } finally {
        occupied = false
      }
    })()
    return closing
  }

  function play(...request: Parameters<Music['play']>) {
    if (!player || !context) return
    if (context.state === 'closed') {
      void release()
      return
    }
    if (context.state !== 'running') {
      // Durante la activación solo interesa la última fase solicitada por el reloj.
      waiting = request
      return
    }
    waiting = undefined
    reason = null
    try {
      player.play(...request)
    } catch {
      reason = 'No se pudo reproducir la música del entrenamiento.'
      void release()
    }
  }

  async function resume(): Promise<boolean> {
    if (!context || !player) return false
    if (context.state === 'closed') {
      void release()
      return false
    }
    const request = ++attempt
    try {
      // No interponer un await antes de resume: el navegador necesita el gesto.
      if (context.state !== 'running') await context.resume()
    } catch {
      if (context && request === attempt) {
        reason = 'No se pudo activar la música. Puedes volver a intentarlo al continuar.'
      }
      return false
    }
    if (!context || request !== attempt || context.state !== 'running') return false
    reason = null
    if (waiting) play(...waiting)
    return !!player
  }

  try {
    const Audio = globalThis.AudioContext ??
      (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Audio) reason = 'Web Audio no está disponible en este dispositivo.'
    else if (occupied) reason = 'Otro entrenamiento está usando el audio.'
    else {
      context = new Audio()
      occupied = true
      player = createMusic(context)
      void resume()
    }
  } catch {
    reason = 'No se pudo iniciar la música en este dispositivo.'
    void release()
  }

  return {
    play,
    stop,
    resume,
    release,
    get reason() {
      if (context?.state === 'closed') return closedReason
      return reason ?? (context?.state === 'running' ? null : 'La música está suspendida.')
    },
    get volume() { return volume },
    set volume(value: number) {
      volume = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
      try {
        if (player) player.volume = volume
      } catch {
        reason = 'No se pudo ajustar el volumen de la música.'
        void release()
      }
    },
  }
}
