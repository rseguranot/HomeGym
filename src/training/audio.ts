import type { Coach } from '../contracts'
import type { Transition } from './session'
import { trainingStore, type Volumes } from './storage'

export interface AudioOptions {
  /** Reproductor local ya creado por la app. Este adaptador no carga pistas. */
  readonly music?: Pick<HTMLMediaElement, 'volume'>
  readonly voiceURI?: Partial<Record<Coach, string>>
}

const latinSpanish = /^es[-_](419|AR|BO|CL|CO|CR|CU|DO|EC|GT|HN|MX|NI|PA|PE|PR|PY|SV|US|UY|VE)(?:[-_]|$)/i

/** Un adaptador por perfil y dispositivo. Llamar a stop al salir del entrenamiento. */
export async function openTrainingAudio(profileId: string, deviceId: string, options: AudioOptions = {}) {
  let volumes = await trainingStore.loadVolumes(profileId, deviceId)
  const speech = globalThis.speechSynthesis
  const Utterance = globalThis.SpeechSynthesisUtterance
  let active: SpeechSynthesisUtterance | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let speaking = false
  let latest: { workoutId: string; startedAtMs: number; revision: number } | undefined

  function mix() {
    if (options.music) options.music.volume = volumes.music * (speaking ? 0.25 : 1)
  }
  mix()

  function release() {
    clearTimeout(timer)
    active = null
    speaking = false
    mix()
  }

  function stop() {
    if (!active) return
    release()
    try { speech.cancel() } catch { /* La síntesis dejó de estar disponible. */ }
  }

  async function setVolumes(next: Volumes) {
    const chosen = { voice: next.voice, music: next.music }
    await trainingStore.saveVolumes(profileId, deviceId, chosen)
    volumes = chosen
    if (!volumes.voice) stop()
    mix()
  }

  function guide({ session, counts }: Transition): boolean {
    if (session.profileId !== profileId) return false
    const { startedAtMs, revision, plan: { workoutId } } = session
    if (latest?.workoutId === workoutId && latest.startedAtMs === startedAtMs && latest.revision >= revision) {
      return false
    }
    latest = { workoutId, startedAtMs, revision }
    if (session.mode.type !== 'running') {
      stop()
      return false
    }
    // Después de un salto del reloj no recitar de golpe las repeticiones pasadas.
    const count = counts.at(-1)
    if (!count || !speech || !Utterance || !volumes.voice) return false
    stop()
    if (session.atMs - count.atMs >= 1_000) return false
    try {
      // Las voces se pueden cargar después del primer gesto. Excluir las que requieren red.
      const voices = speech.getVoices().filter(voice => voice.localService && latinSpanish.test(voice.lang))
      const voice = voices.find(item => item.voiceURI === options.voiceURI?.[count.coach]) ??
        voices.find(item => item.default) ?? voices[0]
      if (!voice) return false
      const message = new Utterance(String(count.rep))
      message.voice = voice
      message.lang = voice.lang
      message.volume = volumes.voice
      message.onstart = () => {
        if (active !== message) return
        speaking = true
        mix()
      }
      message.onend = message.onerror = () => {
        if (active === message) release()
      }
      active = message
      // Algunos motores interrumpidos no emiten end ni error.
      timer = setTimeout(stop, 3_000)
      speech.speak(message)
      return true
    } catch {
      release()
      return false
    }
  }

  return { guide, stop, setVolumes, get volumes() { return { ...volumes } } }
}
