// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openLocalCommands } from '../../src/integration/local-commands'

function result(transcript: string, isFinal = true) {
  return { isFinal, 0: { transcript } }
}

type Results = { resultIndex: number; results: ReturnType<typeof result>[] }
const adapters: ReturnType<typeof openLocalCommands>[] = []

// El único motor disponible en estas pruebas es el doble instalado en la ventana ficticia.
function setup(lang?: string) {
  const instances: Engine[] = []
  const start = vi.fn(() => instances.at(-1)?.onstart?.())
  const abort = vi.fn()
  const available = vi.fn(async () => 'available')
  const install = vi.fn()
  class Engine {
    static available = available
    static install = install
    processLocally = false
    interimResults = true
    continuous = false
    lang = ''
    onstart: (() => void) | null = null
    onresult: ((event: Results) => void) | null = null
    onerror: (() => void) | null = null
    onend: (() => void) | null = null
    start = start
    abort = abort
    stop = vi.fn()
    constructor() { instances.push(this) }
  }
  const page = Object.assign(new EventTarget(), { hidden: false })
  const browser = Object.assign(new EventTarget(), { SpeechRecognition: Engine })
  const userActivation = { isActive: true }
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', browser)
  vi.stubGlobal('navigator', { userActivation })
  function open() {
    const transcript = vi.fn(async (_text: string, _id: string) => {})
    const onUnavailable = vi.fn()
    const adapter = openLocalCommands({ transcript, onUnavailable, lang })
    adapters.push(adapter)
    return { adapter, transcript, onUnavailable }
  }
  return { ...open(), open, instances, start, abort, available, install, page, browser, userActivation }
}

afterEach(() => {
  for (const adapter of adapters.splice(0)) adapter.release()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('órdenes de voz en el dispositivo', () => {
  it('permanece inactivo hasta un gesto y exige el mismo idioma local al consultar y escuchar', async () => {
    const { adapter, available, instances, start, userActivation, page } = setup()
    expect(available).not.toHaveBeenCalled()
    expect(instances).toHaveLength(0)
    userActivation.isActive = false
    expect(await adapter.start()).toBe(false)
    userActivation.isActive = true
    page.hidden = true
    expect(await adapter.start()).toBe(false)
    expect(available).not.toHaveBeenCalled()
    page.hidden = false
    start.mockImplementation(() => {
      expect(instances[0]).toMatchObject({
        processLocally: true, lang: 'es-MX', continuous: true, interimResults: false,
      })
      instances[0].onstart!()
    })
    const activation = adapter.start()
    expect(await adapter.start()).toBe(false)
    expect(await activation).toBe(true)
    expect(await adapter.start()).toBe(true)
    expect(available).toHaveBeenCalledExactlyOnceWith({ langs: ['es-MX'], processLocally: true })
    expect(start).toHaveBeenCalledOnce()
  })

  it.each(['es-BO', 'es-419'])('acepta %s si el motor con prefijo garantiza escucha local', async lang => {
    const { adapter, browser, available, instances } = setup(lang)
    Object.assign(browser, { webkitSpeechRecognition: browser.SpeechRecognition, SpeechRecognition: undefined })
    expect(await adapter.start()).toBe(true)
    expect(available).toHaveBeenCalledExactlyOnceWith({ langs: [lang], processLocally: true })
    expect(instances[0]).toMatchObject({ lang, processLocally: true })
  })

  it('descarta la activación si el navegador no permite verificar el gesto', async () => {
    const { adapter, available, onUnavailable } = setup()
    vi.stubGlobal('navigator', {})
    expect(await adapter.start()).toBe(false)
    expect(available).not.toHaveBeenCalled()
    expect(onUnavailable).toHaveBeenCalledOnce()
  })

  it.each(['es', 'es-ES', 'en-US', ''])('descarta el idioma "%s" antes de consultar el motor', async lang => {
    const { adapter, onUnavailable, available } = setup(lang)
    expect(await adapter.start()).toBe(false)
    expect(available).not.toHaveBeenCalled()
    expect(onUnavailable).toHaveBeenCalledOnce()
  })

  it.each(['downloadable', 'downloading', 'unavailable', 'otro'])('con estado %s no instala ni escucha', async status => {
    const { adapter, onUnavailable, available, install, start } = setup()
    available.mockResolvedValue(status)
    expect(await adapter.start()).toBe(false)
    expect(onUnavailable).toHaveBeenCalledOnce()
    expect(install).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })

  it.each(['sin motor', 'sin consulta', 'consulta denegada', 'sin propiedad', 'propiedad ignorada'])(
    'evita el reconocimiento remoto ante un motor incompatible o bloqueado (%s)', async variant => {
      const { adapter, browser, available, start, onUnavailable } = setup()
      const Engine = browser.SpeechRecognition
      if (variant === 'sin motor') Reflect.deleteProperty(browser, 'SpeechRecognition')
      if (variant === 'sin consulta') Reflect.deleteProperty(Engine, 'available')
      if (variant === 'consulta denegada') available.mockRejectedValue(new Error('Denegado'))
      if (variant === 'sin propiedad' || variant === 'propiedad ignorada') {
        browser.SpeechRecognition = class extends Engine {
          constructor() {
            super()
            if (variant === 'sin propiedad') Reflect.deleteProperty(this, 'processLocally')
            else Object.defineProperty(this, 'processLocally', { get: () => false, set() {} })
          }
        }
      }
      expect(await adapter.start()).toBe(false)
      expect(onUnavailable).toHaveBeenCalledOnce()
      expect(start).not.toHaveBeenCalled()
    },
  )

  it('entrega cada índice final una vez, permite repetir la misma orden y usa identificadores opacos', async () => {
    const { adapter, transcript, instances } = setup()
    await adapter.start()
    const emit = instances[0].onresult!
    emit({ resultIndex: 0, results: [result('pa', false)] })
    expect(transcript).not.toHaveBeenCalled()
    emit({ resultIndex: 0, results: [result(' pausa '), result('más', false)] })
    const results = [result('cambiar'), result('más despacio'), result('  '), result('pausa')]
    emit({ resultIndex: 1, results })
    emit({ resultIndex: 0, results })
    adapter.stop()
    await adapter.start()
    instances[1].onresult!({ resultIndex: 0, results: [result('pausa')] })
    expect(transcript.mock.calls.map(([text]) => text)).toEqual(['pausa', 'más despacio', 'pausa', 'pausa'])
    const ids = transcript.mock.calls.map(([, id]) => id)
    expect(new Set(ids).size).toBe(4)
    expect(ids.every(id => /^[0-9-]+$/.test(id))).toBe(true)
  })

  it('descarta callbacks posteriores a stop, al cambio de sesión y a release', async () => {
    const { adapter, instances, open, abort, transcript, onUnavailable } = setup()
    await adapter.start()
    const { onresult, onerror, onend } = instances[0]
    adapter.stop()
    adapter.stop()
    await adapter.start()
    const lateResult = instances[1].onresult!
    const next = open()
    expect(abort).toHaveBeenCalledOnce()
    await next.adapter.start()
    expect(abort).toHaveBeenCalledTimes(2)
    onresult!({ resultIndex: 0, results: [result('pausa')] })
    onerror!()
    onend!()
    lateResult({ resultIndex: 0, results: [result('continuar')] })
    adapter.release()
    expect(transcript).not.toHaveBeenCalled()
    expect(onUnavailable).not.toHaveBeenCalled()
    const final = instances[2].onresult!
    final({ resultIndex: 0, results: [result('pausa')] })
    next.adapter.release()
    final({ resultIndex: 1, results: [result('pausa'), result('continuar')] })
    expect(next.transcript).toHaveBeenCalledOnce()
    expect(await next.adapter.start()).toBe(false)
    expect(abort).toHaveBeenCalledTimes(3)
  })

  it.each(['stop', 'ocultar', 'release'])('invalida una consulta pendiente con %s', async action => {
    const { adapter, instances, onUnavailable, available, page } = setup()
    let resolve!: (status: string) => void
    available.mockReturnValueOnce(new Promise<string>(done => { resolve = done }))
    const pending = adapter.start()
    if (action === 'ocultar') {
      page.hidden = true
      page.dispatchEvent(new Event('visibilitychange'))
      page.hidden = false
      page.dispatchEvent(new Event('visibilitychange'))
    } else if (action === 'stop') adapter.stop()
    else adapter.release()
    expect(instances).toHaveLength(0)
    if (action !== 'release') expect(await adapter.start()).toBe(true)
    expect(await pending).toBe(false)
    resolve('available')
    expect(instances).toHaveLength(action === 'release' ? 0 : 1)
    expect(onUnavailable).not.toHaveBeenCalled()
  })

  it('espera al inicio confirmado por el motor antes de aceptar órdenes', async () => {
    const { adapter, instances, start, transcript } = setup()
    start.mockImplementationOnce(() => {})
    const result = adapter.start()
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    expect(await adapter.start()).toBe(false)
    const event = { resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'pausa' } }] }
    instances[0].onresult!(event)
    expect(transcript).not.toHaveBeenCalled()
    instances[0].onstart!()
    expect(await result).toBe(true)
    instances[0].onresult!(event)
    expect(transcript).toHaveBeenCalledOnce()
  })

  it('el usuario puede cancelar mientras el motor espera permiso', async () => {
    const { adapter, instances, start, abort, onUnavailable } = setup()
    start.mockImplementationOnce(() => {})
    const result = adapter.start()
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    const late = instances[0].onstart!
    expect(adapter.stop()).toBe(true)
    expect(await result).toBe(false)
    late()
    expect(abort).toHaveBeenCalledOnce()
    expect(onUnavailable).not.toHaveBeenCalled()
    expect(await adapter.start()).toBe(true)
  })

  it.each(['disponibilidad', 'inicio'])('cancela una activación que se atasca durante %s', async phase => {
    vi.useFakeTimers()
    const { adapter, available, start, instances, abort, onUnavailable, transcript } = setup()
    let reportAvailable: (() => void) | undefined
    if (phase === 'disponibilidad') {
      available.mockReturnValueOnce(new Promise(resolve => { reportAvailable = () => resolve('available') }))
    } else {
      start.mockImplementationOnce(() => {})
    }
    const pending = adapter.start()
    await vi.advanceTimersByTimeAsync(29_999)
    expect(onUnavailable).not.toHaveBeenCalled()
    const late = instances[0]?.onstart
    await vi.advanceTimersByTimeAsync(1)
    expect(await pending).toBe(false)
    expect(abort).toHaveBeenCalledTimes(phase === 'inicio' ? 1 : 0)
    expect(onUnavailable).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('a tiempo'))
    reportAvailable?.()
    late?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(start).toHaveBeenCalledTimes(phase === 'inicio' ? 1 : 0)
    expect(transcript).not.toHaveBeenCalled()
    expect(await adapter.start()).toBe(true)
  })

  it.each(['ocultar', 'pagehide', 'error', 'fin'])('se detiene por %s y requiere otro gesto', async action => {
    const { adapter, page, browser, instances, abort, start, transcript, onUnavailable } = setup()
    await adapter.start()
    const { onresult, onend, onerror } = instances[0]
    if (action === 'ocultar') {
      page.hidden = true
      page.dispatchEvent(new Event('visibilitychange'))
    } else if (action === 'pagehide') browser.dispatchEvent(new Event('pagehide'))
    else if (action === 'error') onerror!()
    else onend!()
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
    browser.dispatchEvent(new Event('pageshow'))
    onerror!()
    onresult!({ resultIndex: 0, results: [result('continuar')] })
    expect(abort).toHaveBeenCalledTimes(action === 'fin' ? 0 : 1)
    expect(instances[0]).toMatchObject({ onresult: null, onerror: null, onend: null })
    expect(start).toHaveBeenCalledOnce()
    expect(transcript).not.toHaveBeenCalled()
    expect(onUnavailable).toHaveBeenCalledTimes(action === 'error' || action === 'fin' ? 1 : 0)
    expect(await adapter.start()).toBe(true)
  })

  it('interrumpe la escucha ante fallos sin divulgar el texto ni propagar errores del motor', async () => {
    const { adapter, transcript, instances, abort, start, onUnavailable } = setup()
    const error = new Error('texto ficticio')
    start.mockImplementationOnce(() => { throw error })
    abort.mockImplementation(() => { throw error })
    expect(await adapter.start()).toBe(false)
    await adapter.start()
    transcript.mockRejectedValueOnce(error)
    instances[1].onresult!({ resultIndex: 0, results: [result(error.message)] })
    await Promise.resolve()
    expect(abort).toHaveBeenCalledTimes(2)
    expect(instances[1].stop).toHaveBeenCalledOnce()
    expect(onUnavailable).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(onUnavailable.mock.calls)).not.toContain(error.message)
  })

  it('ignora los índices restantes si la primera orden cierra la sesión', async () => {
    const { adapter, transcript, instances, abort } = setup()
    await adapter.start()
    transcript.mockImplementationOnce(async () => adapter.release())
    instances[0].onresult!({ resultIndex: 0, results: [result('confirmar'), result('continuar')] })
    expect(transcript).toHaveBeenCalledOnce()
    expect(abort).toHaveBeenCalledOnce()
  })

  it('un rechazo tardío de la sesión anterior no cancela la nueva', async () => {
    const { adapter, transcript, instances, abort, onUnavailable } = setup()
    let reject!: () => void
    transcript.mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail }))
    await adapter.start()
    instances[0].onresult!({ resultIndex: 0, results: [result('pausa')] })
    adapter.stop()
    await adapter.start()
    reject()
    await Promise.resolve()
    expect(abort).toHaveBeenCalledOnce()
    expect(onUnavailable).not.toHaveBeenCalled()
  })
})
