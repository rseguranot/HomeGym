import { expect, test, type Page } from '@playwright/test'
import { selectTime } from '../time-field'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

function button(page: Page, name: string | RegExp) {
  return page.getByRole('button', { name, exact: true })
}

async function acceptPlan(page: Page) {
  await button(page, 'Entrar como Ana').tap()
  const form = page.getByRole('form', { name: 'Cuestionario inicial' })
  const next = form.getByRole('button', { name: 'Continuar', exact: true })
  const later = form.getByRole('button', { name: 'Responder después', exact: true })
  async function choose(...names: string[]) {
    for (const name of names) {
      await form.getByLabel(name, { exact: true }).check()
      await next.tap()
    }
  }
  await expect(form.getByRole('heading')).toBeFocused()
  const age = form.getByRole('spinbutton', { name: 'Edad ficticia en años' })
  await age.fill('28')
  await expect(age).toHaveValue('28')
  await next.tap()
  await expect(form.getByRole('heading')).toHaveAccessibleDescription('Pregunta 2 de 21')
  await choose('Femenino', 'Ganar fuerza')
  await later.tap() // Zonas
  await later.tap() // Capacidades
  await later.tap() // Próxima meta
  await choose('Principiante')
  await later.tap() // Peso
  await later.tap() // Estatura
  for (const name of ['Lunes', 'Miércoles', 'Viernes']) {
    await form.getByRole('checkbox', { name, exact: true }).check()
  }
  await next.tap()
  await selectTime(form, 'Hora de entrenamiento', '7', '05', 'AM')
  await next.tap()
  await choose('20 min', 'Casa', 'Sin equipo')
  await later.tap() // Objetos de la casa
  await choose('Sin saltos', 'Vegetariana', 'Ninguna')
  await later.tap() // Alimentos que prefiere evitar
  await choose('Dame ánimo')
  await form.getByRole('button', { name: 'Ver mi plan' }).tap()
  await expect(page.getByTestId('day').first()).toContainText('7:05 AM')
  await button(page, 'Aceptar mi plan').tap()
}

async function selectFirstWorkout(page: Page) {
  // El calendario se abre en miércoles. Seleccionar el lunes también después de la reapertura.
  const monday = button(page, /^lunes\D+14\b/i)
  await monday.tap()
  await expect(monday).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('navigation').getByRole('button', { name: 'Entrenamiento' }).tap()
  await expect(page.getByRole('heading', { name: 'Entrenamiento', exact: true })).toBeVisible()
}

async function expectSilent(page: Page) {
  const silent = await page.evaluate(() => {
    const outputs = ['AudioContext', 'webkitAudioContext', 'speechSynthesis']
    const media = document.querySelectorAll<HTMLMediaElement>('audio,video')
    return (
      outputs.every((key) => Reflect.get(window, key) === undefined) &&
      Array.from(media).every((item) => item.paused || item.muted || item.volume === 0)
    )
  })
  expect(silent, 'La prueba debe funcionar sin música ni voz reales').toBe(true)
}

test('la demo recupera en pausa el entrenamiento sin conexión y permite parar por molestia', async ({
  page,
  context,
}) => {
  // Aplicar antes de cargar la app en ambas pestañas, sin modificar el controlador ni IndexedDB.
  await context.addInitScript(() => {
    for (const key of [
      'AudioContext',
      'webkitAudioContext',
      'speechSynthesis',
      'SpeechSynthesisUtterance',
      'SpeechRecognition',
      'webkitSpeechRecognition',
    ]) {
      Object.defineProperty(window, key, { value: undefined })
    }
    HTMLMediaElement.prototype.play = async function () {
      this.muted = true
    }
  })
  await page.clock.setFixedTime(new Date('2026-12-16T12:00:00Z'))
  await page.goto('/')
  await acceptPlan(page)
  await selectFirstWorkout(page)
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state), {
      timeout: 15000,
    })
    .toBe('activated')
  await button(page, 'Empezar entrenamiento').tap()
  await expect(button(page, 'Pausar')).toBeVisible()
  await expectSilent(page)
  await button(page, 'Pausar').tap()
  await expect(button(page, 'Reanudar')).toBeVisible()

  await context.setOffline(true)
  await page.close()
  const reopened = await context.newPage()
  const response = await reopened.goto('/')
  expect(response?.ok()).toBe(true)
  expect(await reopened.evaluate(() => navigator.onLine)).toBe(false)
  await selectFirstWorkout(reopened)
  await button(reopened, 'Abrir sesión').tap()
  await expect(button(reopened, 'Reanudar')).toBeVisible()
  await button(reopened, 'Reanudar').tap()
  await expect(button(reopened, 'Reanudar')).toBeHidden()
  await expect(button(reopened, 'Pausar')).toBeEnabled()
  await expectSilent(reopened)
  await button(reopened, 'Tengo una molestia').tap()
  await expect(button(reopened, 'Reanudar')).toBeVisible()
  await button(reopened, 'Guardar y salir').tap()
  await expect(button(reopened, 'Abrir sesión')).toBeVisible()
})

test('el reproductor conserva ocho repeticiones, el resumen y la duración original de la semana', async ({
  page,
}) => {
  await page.addInitScript(() => {
    for (const key of [
      'AudioContext',
      'webkitAudioContext',
      'speechSynthesis',
      'SpeechSynthesisUtterance',
    ]) {
      Object.defineProperty(window, key, { value: undefined })
    }
  })
  await page.clock.install({ time: new Date('2026-12-16T12:00:00Z') })
  await page.goto('/')
  await acceptPlan(page)
  await selectFirstWorkout(page)
  await page.getByText('Ajustar solo esta sesión').tap()
  await page.getByLabel('Minutos disponibles').fill('15')
  await button(page, 'Empezar entrenamiento').tap()
  const dialog = page.getByRole('dialog', { name: 'Entrenamiento guiado' })
  await expect(button(page, 'Pausar')).toBeVisible()
  await page.clock.fastForward(32_000)
  await expect(dialog.getByRole('progressbar', { name: 'Repeticiones guiadas' })).toBeVisible()
  await expect
    .poll(() => dialog.evaluate((d) => d.scrollWidth - d.clientWidth))
    .toBeLessThanOrEqual(1)
  if (process.env.HG_CHECK_UI === '1') {
    await page.screenshot({ path: 'private/player-' + test.info().project.name + '.png' })
  }
  await page.clock.fastForward(30_000)
  const count = dialog.getByLabel('Repeticiones realizadas')
  await expect(count).toHaveValue('10')
  await count.fill('8')
  await button(page, 'Corregir').tap()
  await button(page, 'Terminar entrenamiento').tap()
  await button(page, 'Confirmar').tap()
  await dialog.getByLabel('¿Cómo te sentiste?').fill('Prueba de ritmo')
  await dialog.getByRole('radio', { name: 'Adecuada' }).check()
  await button(page, 'Guardar valoración').tap()
  await expect(button(page, 'Cerrar resumen')).toBeVisible()
  await button(page, 'Cerrar resumen').tap()
  await expect(button(page, 'Ver resultado')).toBeVisible()
  await page.reload()
  await button(page, 'Progreso').tap()
  await expect(page.getByText(/8 repeticiones/)).toHaveCount(1)
  await button(page, 'Inicio').tap()
  await button(page, /^lunes\D+14\b/i).tap()
  await expect(page.getByRole('button', { name: /Ver rutina/ })).toContainText('20 min')
})

test('la música de entrenamiento sigue sin red, baja durante el conteo y se detiene al pausar', async ({ page, context }) => {
  await page.addInitScript(() => {
    const Audio = window.AudioContext as typeof AudioContext | undefined
    if (!Audio) return
    class ProbedAudio extends Audio {
      private silent = this.createMediaStreamDestination()
      private output?: AudioParam
      override get destination(): AudioDestinationNode {
        // Mantener el grafo real sin conectarlo a los altavoces del equipo de CI.
        return this.silent as unknown as AudioDestinationNode
      }
      override createGain() {
        const gain = super.createGain()
        if (!this.output) {
          // Conservar el AudioParam que instrumentamos durante toda la sesión.
          const output = this.output = gain.gain
          const target = output.setTargetAtTime.bind(output)
          output.setTargetAtTime = (value, at, smoothing) => {
            document.body.dataset.musicTarget = String(value)
            return target(value, at, smoothing)
          }
        }
        return gain
      }
      override createBufferSource() {
        const source = super.createBufferSource()
        const start = source.start.bind(source)
        const stop = source.stop.bind(source)
        source.start = (when, offset, duration) => {
          start(when, offset, duration)
          const wave = source.buffer?.getChannelData(0)
          document.body.dataset.musicSignal = String(wave?.some(sample => Math.abs(sample) > 0.005) ?? false)
          document.body.dataset.musicStarts = String(Number(document.body.dataset.musicStarts ?? 0) + 1)
        }
        source.stop = when => {
          stop(when)
          document.body.dataset.musicStops = String(Number(document.body.dataset.musicStops ?? 0) + 1)
        }
        return source
      }
    }
    class Utterance {
      onstart?: () => void
      constructor(readonly text: string) {}
    }
    Object.defineProperty(window, 'AudioContext', { value: ProbedAudio })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ localService: true, lang: 'es-MX' }],
      speak(message: Utterance) { message.onstart?.() },
      cancel() {},
    } })
  })
  await page.clock.install({ time: new Date('2026-12-16T12:00:00Z') })
  await page.clock.pauseAt(new Date('2026-12-16T12:00:01Z'))
  await page.goto('/')
  test.skip(!await page.evaluate(() => typeof AudioContext === 'function'), 'El motor carece de Web Audio.')
  await acceptPlan(page)
  await selectFirstWorkout(page)
  await context.setOffline(true)
  try {
    const body = page.locator('body')
    await button(page, 'Empezar entrenamiento').tap()
    await expect(body).toHaveAttribute('data-music-starts', '1')
    await expect(body).toHaveAttribute('data-music-signal', 'true')
    await expect(body).toHaveAttribute('data-music-target', '0.5')
    await page.clock.fastForward(39_250)
    const reps = page.getByRole('progressbar', { name: 'Repeticiones guiadas' })
    await expect(reps).toHaveAttribute('aria-valuenow', '3')
    await expect(body).toHaveAttribute('data-music-target', '0.125')
    await button(page, 'Pausar').tap()
    await expect(button(page, 'Reanudar')).toBeVisible()
    await expect(body).toHaveAttribute('data-music-target', '0.5')
    await expect(body).toHaveAttribute('data-music-stops', '1')
    await page.clock.fastForward(15_000)
    await expect(reps).toHaveAttribute('aria-valuenow', '3')
    await expect(body).toHaveAttribute('data-music-starts', '1')
    await button(page, 'Reanudar').tap()
    await expect(body).toHaveAttribute('data-music-starts', '2')
    await page.clock.fastForward(3250)
    await expect(reps).toHaveAttribute('aria-valuenow', '4')
    await expect(body).toHaveAttribute('data-music-target', '0.125')
    await button(page, 'Guardar y salir').tap()
    await expect(body).toHaveAttribute('data-music-stops', '2')
    await expect(button(page, 'Abrir sesión')).toBeEnabled()
  } finally {
    await context.setOffline(false)
  }
})

test('el control por voz local demuestra, pausa, reanuda y corrige una serie desde el reproductor', async ({ page }) => {
  test.setTimeout(75_000)
  await page.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext']) {
      Object.defineProperty(window, key, { value: undefined })
    }
    class Utterance {
      onstart?: () => void
      constructor(readonly text: string) {}
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ localService: true, lang: 'es-MX' }],
      speak(message: Utterance) {
        if (/^\d+$/.test(message.text)) {
          document.body.dataset.lastSpokenRep = message.text
          document.body.dataset.speakingRep = message.text
        }
        message.onstart?.()
      },
      cancel() { delete document.body.dataset.speakingRep },
    } })
    class Recognition {
      static async available(options: { langs: string[]; processLocally: boolean }) {
        document.body.dataset.voiceAvailability = JSON.stringify(options)
        return options.processLocally && document.body.dataset.voicePackage !== 'missing'
          ? 'available' : 'unavailable'
      }
      lang = ''
      processLocally = false
      onstart?: () => void
      onresult?: (result: { resultIndex: number; results: unknown[] }) => void
      onend?: () => void
      private results: unknown[] = []
      private receive = (event: Event) => {
        const { text, final } = (event as CustomEvent<{ text: string; final: boolean }>).detail
        const index = this.results.length
        this.results.push({ 0: { transcript: text }, isFinal: final })
        this.onresult?.({ resultIndex: index, results: this.results })
      }
      start() {
        document.body.dataset.voiceEngine = this.processLocally ? this.lang : 'remoto'
        window.addEventListener('homegym-test-transcript', this.receive)
        window.addEventListener('homegym-test-listening-ended', this.end)
        if (document.body.dataset.voiceWait === 'yes') {
          window.addEventListener('homegym-test-listening-started', this.confirm, { once: true })
        } else this.confirm()
      }
      abort() {
        delete document.body.dataset.voiceEngine
        window.removeEventListener('homegym-test-transcript', this.receive)
        window.removeEventListener('homegym-test-listening-ended', this.end)
        window.removeEventListener('homegym-test-listening-started', this.confirm)
      }
      private confirm = () => { this.onstart?.() }
      private end = () => {
        this.abort()
        this.onend?.()
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Recognition })
  })
  const speak = (text: string, final = true) => page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('homegym-test-transcript', { detail }))
  }, { text, final })
  await page.clock.install({ time: new Date('2026-12-16T12:00:00Z') })
  await page.clock.pauseAt(new Date('2026-12-16T12:00:01Z'))
  await page.goto('/')
  await acceptPlan(page)
  await selectFirstWorkout(page)
  await button(page, 'Empezar entrenamiento').tap()
  await expect(page.locator('body')).not.toHaveAttribute('data-voice-availability')
  await page.evaluate(() => { document.body.dataset.voiceWait = 'yes' })
  await button(page, 'Activar control por voz').tap()
  await expect(page.getByText('Comprobando el micrófono…', { exact: true })).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-voice-engine', 'es-MX')
  await expect(page.getByText(/^Escucha local activada/)).toHaveCount(0)
  await page.evaluate(() => {
    delete document.body.dataset.voiceWait
    window.dispatchEvent(new Event('homegym-test-listening-started'))
  })
  await expect(page.getByText(/^Escucha local activada/)).toBeVisible()
  await expect(button(page, 'Desactivar control por voz')).toHaveAttribute('aria-pressed', 'true')
  const body = page.locator('body')
  await expect(body).toHaveAttribute('data-voice-availability', JSON.stringify({ langs: ['es-MX'], processLocally: true }))
  await expect(body).toHaveAttribute('data-voice-engine', 'es-MX')

  await page.clock.fastForward(39_250)
  const reps = page.getByRole('progressbar', { name: 'Repeticiones guiadas' })
  await expect(reps).toHaveAttribute('aria-valuenow', '3')
  await expect(body).toHaveAttribute('data-speaking-rep', '3')
  await speak('pausa', false)
  await expect(button(page, 'Pausar')).toBeVisible()
  await speak('repetir demostración')
  await expect(page.getByText('Demostración · Conteo en pausa', { exact: true })).toBeVisible()
  await expect(body).not.toHaveAttribute('data-speaking-rep')
  await page.clock.fastForward(10_000)
  await expect(reps).toHaveAttribute('aria-valuenow', '3')
  await expect(body).toHaveAttribute('data-last-spoken-rep', '3')
  await speak('continuar')
  await expect(button(page, 'Pausar')).toBeEnabled()
  await speak('terminar entrenamiento')
  const close = page.getByRole('dialog', { name: '¿Terminar el entrenamiento?' })
  await expect(close).toBeVisible()
  await speak('cancelar')
  await expect(close).toBeHidden()
  await expect(button(page, 'Reanudar')).toBeEnabled()
  await page.clock.fastForward(10_000)
  await expect(reps).toHaveAttribute('aria-valuenow', '3')
  await speak('continuar')
  await expect(button(page, 'Pausar')).toBeEnabled()
  await speak('pausa')
  await expect(button(page, 'Reanudar')).toBeVisible()
  await page.clock.fastForward(20_000)
  await expect(reps).toHaveAttribute('aria-valuenow', '3')
  await speak('continuar')
  await expect(button(page, 'Pausar')).toBeVisible()
  await page.clock.fastForward(3250)
  await expect(reps).toHaveAttribute('aria-valuenow', '4')
  await expect(body).toHaveAttribute('data-last-spoken-rep', '4')
  await page.clock.fastForward(25_750)
  const count = page.getByLabel('Repeticiones realizadas')
  await expect(count).toHaveValue('10')
  await speak('hice ocho repeticiones')
  await expect(count).toHaveValue('8')
  for (const _ of [1, 2]) {
    await page.evaluate(() => window.dispatchEvent(new Event('homegym-test-listening-ended')))
    await expect(button(page, 'Activar control por voz')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByText(/Terminó la escucha local/)).toBeVisible()
    await expect(body).not.toHaveAttribute('data-voice-engine')
    await button(page, 'Activar control por voz').tap()
    await expect(body).toHaveAttribute('data-voice-engine', 'es-MX')
    await expect(page.getByText(/Terminó la escucha local/)).toHaveCount(0)
  }
  await button(page, 'Guardar y salir').tap()
  await expect(body).not.toHaveAttribute('data-voice-engine')
  await button(page, 'Abrir sesión').tap()
  await expect(count).toHaveValue('8')
  const activate = button(page, 'Activar control por voz')
  await expect(activate).toHaveAttribute('aria-pressed', 'false')
  await body.evaluate(element => { element.dataset.voiceWait = 'yes' })
  await activate.tap()
  await expect(body).toHaveAttribute('data-voice-engine', 'es-MX')
  await page.clock.fastForward(30_000)
  await expect(page.getByText(/^No se pudo iniciar la escucha local a tiempo/)).toBeVisible()
  await expect(activate).toHaveAttribute('aria-pressed', 'false')
  await expect(body).not.toHaveAttribute('data-voice-engine')
  await expect(button(page, 'Reanudar')).toBeEnabled()
  await page.evaluate(() => {
    delete document.body.dataset.voiceWait
    window.dispatchEvent(new Event('homegym-test-listening-started'))
  })
  await expect(page.getByText(/^Escucha local activada/)).toHaveCount(0)
  await body.evaluate(element => { element.dataset.voicePackage = 'missing' })
  await activate.tap()
  await expect(page.getByText('Este dispositivo no ofrece reconocimiento local en el idioma seleccionado.')).toBeVisible()
  await expect(activate).toHaveAttribute('aria-pressed', 'false')
  await expect(body).not.toHaveAttribute('data-voice-engine')
  await button(page, 'Reanudar').tap()
  await expect(button(page, 'Pausar')).toBeEnabled()
  await body.evaluate(element => { delete element.dataset.voicePackage })
  await activate.tap()
  await expect(body).toHaveAttribute('data-voice-engine', 'es-MX')
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (...args) {
      if (this.name === 'homegym-training' && args[1] === 'readwrite') {
        IDBDatabase.prototype.transaction = transaction
        throw new DOMException('Fallo de guardado de prueba', 'QuotaExceededError')
      }
      return transaction.apply(this, args)
    }
  })
  await button(page, 'Pausar').tap()
  await expect(body).not.toHaveAttribute('data-voice-engine')
  await expect(activate).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByText('Terminó la escucha local. Vuelve a abrir el entrenamiento.')).toBeVisible()
})
