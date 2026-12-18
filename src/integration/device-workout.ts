import type { AccountView } from '../contracts/accounts'
import { openWorkout, openAccountWorkout } from './workout'
import { openDeviceMusic } from './audio-device'
import { openLocalCommands } from './local-commands'
import type { Command, Session } from '../training'

type DemoOptions = Omit<Parameters<typeof openWorkout>[0], 'music' | 'onFailure'>
type PrivateOptions = Omit<Parameters<typeof openAccountWorkout>[1], 'music' | 'onFailure'>
export type DeviceWorkout = (
  ({ mode: 'demo' } & DemoOptions) | ({ mode: 'account'; view: AccountView } & PrivateOptions)
) & {
  onVoiceNotice: (message: string) => void
  lang?: string
}

/**
 * Único punto de entrada desde el gesto Empezar. Escuchar requiere otra acción
 * explícita y se mantiene separado de la reproducción de música y conteos.
 */
export async function beginDeviceWorkout(options: DeviceWorkout) {
  const music = openDeviceMusic()
  let controller: Awaited<ReturnType<typeof openWorkout>> | undefined
  let input: ReturnType<typeof openLocalCommands> | undefined
  function render(session: Session) {
    if (session.mode.type === 'closing' || session.mode.type === 'finished') input?.stop()
    options.render(session)
  }
  function onFailure() {
    if (input?.stop()) options.onVoiceNotice('Terminó la escucha local. Vuelve a abrir el entrenamiento.')
  }
  try {
    const playback = { music, render, onFailure }
    controller =
      options.mode === 'account'
        ? await openAccountWorkout(options.view, { ...options, ...playback })
        : await openWorkout({ ...options, ...playback })
    const running = controller
    const microphone = openLocalCommands({
      transcript: running.transcript,
      onUnavailable: options.onVoiceNotice,
      lang: options.lang,
    })
    input = microphone
    function silenceInput() {
      if (running.suspended) microphone.stop()
    }
    document.addEventListener('visibilitychange', silenceInput)
    window.addEventListener('pagehide', silenceInput)
    let closing: ReturnType<typeof running.close> | undefined
    function close() {
      if (!closing) {
        document.removeEventListener('visibilitychange', silenceInput)
        window.removeEventListener('pagehide', silenceInput)
        microphone.release()
        closing = running.close().finally(() => music.release())
      }
      return closing
    }
    return {
      command(action: Command, id?: string) {
        if (!running.suspended && (action.type === 'resume' || action.type === 'restart'))
          void music.resume()
        return running.command(action, id)
      },
      listen() {
        if (running.suspended || ['finished', 'closing'].includes(running.session.mode.type))
          return Promise.resolve(false)
        options.onVoiceNotice('')
        return microphone.start()
      },
      stopListening: () => microphone.stop(),
      close,
      setVolumes: running.setVolumes,
      get session() {
        return running.session
      },
      get volumes() {
        return running.volumes
      },
      get musicIssue() {
        return music.reason
      },
    }
  } catch (error) {
    try {
      await controller?.close()
    } finally {
      await music.release()
    }
    throw error
  }
}
