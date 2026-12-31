// node scripts/probar-actualizacion.mjs private/web07 private/web08
// node scripts/probar-actualizacion.mjs private/web08 private/web09 --desde-08
// node scripts/probar-actualizacion.mjs private/web09 private/web10 --desde-09
// node scripts/probar-actualizacion.mjs private/web10 private/web11 --desde-10
// node scripts/probar-actualizacion.mjs private/web11 private/web12 --desde-11
// node scripts/probar-actualizacion.mjs private/web12 private/web13 --desde-12
// node scripts/probar-actualizacion.mjs private/web13 private/web14 --desde-13
// node scripts/probar-actualizacion.mjs private/web14 dist --desde-14
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, relative, resolve } from 'node:path'
import { chromium, devices, expect, webkit } from '@playwright/test'

const args = process.argv.slice(2)
const routes = new Map([
  [undefined, { source: '0.7.0', targets: ['0.8.0', '0.9.0'] }],
  ['--desde-08', { source: '0.8.0', targets: ['0.9.0'] }],
  ['--desde-09', { source: '0.9.0', targets: ['0.10.0'] }],
  ['--desde-10', { source: '0.10.0', targets: ['0.11.0'] }],
  ['--desde-11', { source: '0.11.0', targets: ['0.12.0'] }],
  ['--desde-12', { source: '0.12.0', targets: ['0.13.0'] }],
  ['--desde-13', { source: '0.13.0', targets: ['0.14.0'] }],
  ['--desde-14', { source: '0.14.0', targets: ['0.15.0'] }],
])
assert(args.length >= 2 && args.length <= 3 && routes.has(args[2]),
  'Uso: node scripts/probar-actualizacion.mjs origen destino [--desde-08|--desde-09|--desde-10|--desde-11|--desde-12|--desde-13|--desde-14]')
const { source, targets } = routes.get(args[2])
const cards = source !== '0.7.0'

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2',
}

function assets(folder) {
  const root = resolve(folder)
  const files = new Map()
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !types[extname(entry.name)] || entry.name === 'sw.js') continue
    const file = join(entry.parentPath, entry.name)
    files.set('/' + relative(root, file).replaceAll('\\', '/'), readFileSync(file))
  }
  assert(files.has('/index.html'), 'Falta index.html en la carpeta de assets/public ' + folder)
  return files
}

function questionnaire(page, cards) {
  const button = name => page.getByRole('button', { name, exact: true })
  const form = page.getByRole('form', { name: 'Cuestionario inicial' })
  const time = form.getByLabel('Hora de entrenamiento', { exact: true })
  const next = button('Continuar')
  const later = button('Responder después')
  const back = button('Atrás')
  async function answer(role, ...options) {
    for (const name of options) {
      await form.getByRole(role, { name, exact: true }).check()
      await next.click()
    }
  }
  async function start(profile, gender, goal, days) {
    await button('Entrar como ' + profile).click()
    await form.getByLabel('Edad ficticia en años').fill('28')
    await next.click()
    await answer('radio', gender, goal)
    if (cards) {
      await answer('checkbox', 'Abdomen', 'Mejorar movilidad')
      await answer('radio', 'Mantener el progreso')
    }
    await answer('radio', 'Principiante')
    if (cards) {
      await later.click() // Peso
      await later.click() // Estatura
    }
    for (const name of days) await form.getByRole('checkbox', { name, exact: true }).check()
    await next.click()
  }
  async function prepareAna() {
    await start('Ana', 'Femenino', 'Ganar fuerza', ['Lunes', 'Miércoles', 'Viernes'])
    await expect(time).toBeVisible()
    if (await time.evaluate(el => el.tagName === 'INPUT')) {
      await time.fill('07:05')
    } else {
      await form.getByLabel('Hora de entrenamiento · hora').selectOption('7')
      await form.getByLabel('Hora de entrenamiento · minutos').selectOption('05')
      await expect(form.getByLabel('Hora de entrenamiento · AM o PM')).toHaveValue('AM')
    }
    await next.click()
    await answer('radio', '20 min', 'Casa')
    await answer('checkbox', 'Sin equipo')
    if (cards) await answer('checkbox', 'Silla estable')
    await answer('checkbox', 'Sin saltos')
    await answer('radio', 'Vegetariana')
    await answer('checkbox', 'Ninguna')
    if (cards) await later.click() // Alimentos que prefiere evitar
    await form.getByRole('radio', { name: 'Dame ánimo' }).check()
    if (cards) {
      await next.click()
      await form.getByRole('checkbox', { name: 'Que me expliques por qué' }).check()
    }
    await button('Ver mi plan').click()
  }
  return { button, form, time, next, later, back, start, prepareAna }
}

async function verify(page, origin, replace) {
  const { button, form, time, next, later, back, start, prepareAna } = questionnaire(page, cards)
  const testDiary = source === '0.14.0'
  const diary = page.getByRole('region', { name: 'Diario de comidas' })
  const breakfast = 'Tostada de prueba'
  const corrected = 'Tostada y tomate de prueba'
  async function saveMeal(title, kcal, editing = false) {
    const editor = page.getByRole('dialog', { name: editing ? 'Editar comida' : 'Agregar comida', exact: true })
    await expect(editor.getByRole('combobox', { name: 'Turno', exact: true })).toHaveValue('Desayuno')
    await editor.getByLabel('Plato', { exact: true }).fill(title)
    await editor.getByLabel(/Kcal estimadas/).fill(String(kcal))
    await editor.getByLabel(/Revisé la porción/).check()
    await button('Revisar comida').click()
    await button(editing ? 'Confirmar cambios' : 'Confirmar comida').click()
    await expect(diary).toContainText(kcal + ' kcal')
    await expect(diary.getByRole('button')).toHaveCount(1)
    await expect(diary.getByRole('button', { name: 'Desayuno · ' + title, exact: true })).toBeVisible()
  }
  let twelveHour = false
  async function checkSavedTime() {
    if (!twelveHour) return expect(time).toHaveValue('16:45')
    await expect(form.getByLabel('Hora de entrenamiento · hora')).toHaveValue('4')
    await expect(form.getByLabel('Hora de entrenamiento · minutos')).toHaveValue('45')
    await expect(form.getByLabel('Hora de entrenamiento · AM o PM')).toHaveValue('PM')
  }
  async function checkPlan(registered = 0) {
    await expect(page.getByRole('heading', { name: /Hola,\s*Ana/i })).toBeVisible()
    await button(/^lunes\D+14\b/i).click()
    await expect(button(twelveHour ? /6:35 PM.*Ver rutina/i : /18:35.*Ver rutina/i)).toBeVisible()
    await button(/^miércoles\D+16\b/i).click()
    await expect(button(twelveHour ? /7:05 AM.*Ver rutina/i : /07:05.*Ver rutina/i)).toBeVisible()
    await button('Progreso').click()
    await expect(page.getByText('3 sesiones previstas', { exact: true })).toBeVisible()
    await expect(page.getByText(registered + ' de 35 comidas registradas', { exact: true })).toBeVisible()
  }
  async function checkVersion(versions) {
    await button('Mi perfil').click()
    const profile = page.getByRole('dialog', { name: 'Mi perfil' })
    await expect(profile.getByRole('heading', { name: 'Ana', exact: true })).toBeVisible()
    const label = profile.getByText(/^HomeGym .* · Simulación local$/)
    await expect(label).toBeVisible()
    const actual = await label.textContent()
    const version = versions.find(value => actual === 'HomeGym ' + value + ' · Simulación local')
    assert(version, 'Se esperaba HomeGym ' + versions.join(' o ') + ' y se encontró ' + actual)
    return version
  }
  async function checkCoach(minor) {
    await button('Hablar con Sofía').click()
    const chat = page.getByRole('dialog')
    const question = chat.getByLabel('Pregunta sobre tu plan')
    const reply = chat.getByRole('status')
    await question.fill('¿Cómo me fue el lunes?')
    await button('Consultar').click()
    await expect(reply).toContainText(/lunes\D+14\b.*No hay un cierre registrado/i)
    await expect(reply).not.toContainText('Empiezas con')
    await question.fill('¿Qué hay de merienda el martes por la tarde?')
    await button('Consultar').click()
    await expect(reply).toContainText(/martes\D+15\b.*Merienda de la tarde · \S/i)
    await expect(reply).not.toContainText('Merienda de la mañana')
    if (minor >= 11) {
      await button('Cerrar').click()
      await button('Alimentación').click()
      if (!testDiary) {
        await page.getByLabel('Porciones por persona', { exact: true }).fill('1')
        await button('Confirmar porciones').click()
      }
      await expect(page.getByRole('combobox', { name: 'Período del menú' })).toHaveValue('7')
      await button('Hablar con Sofía').click()
      await question.fill('¿Cómo preparo el desayuno del lunes?')
      await button('Consultar').click()
      await expect(reply).toContainText(/Desayuno del lunes\D+14\b/i)
      await expect(reply).toContainText('Ingredientes para 1 porción')
    }
    if (minor >= 12) {
      // checkPlan dejó seleccionado el miércoles. La rutina de hoy corresponde al lunes ajustado.
      await button('Cerrar').click()
      await button('Inicio').click()
      const monday = button(/^lunes\D+14\b/i)
      await monday.click()
      await button('Hablar con Sofía').click()
      await question.fill('Hoy quiero piernas veinte minutos sin equipo')
      await button('Consultar').click()
      await expect(reply).toContainText(/Enfoque en piernas.*lunes\D+14\b.*20 minutos sin equipo/i)
      await button('Revisar en Entrenamiento').click()
      await expect(button('Entrenamiento')).toHaveAttribute('aria-current', 'page')
      await expect(monday).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByText('Enfoque en piernas', { exact: true })).toBeVisible()
      await expect(page.getByText(twelveHour ? /^20 minutos · 6:35 PM · / : /^20 minutos · 18:35 · /)).toBeVisible()
      await expect(button('Empezar entrenamiento')).toBeEnabled()
    }
  }

  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  assert.equal((await page.goto(origin, { waitUntil: 'domcontentloaded' })).status(), 200)
  await prepareAna()
  // El ajuste manual permite detectar una regeneración a partir de las respuestas.
  await button('Hacer ajustes').click()
  await page.getByLabel('Nueva hora').fill('18:35')
  await button('Guardar horario').click()
  await expect(page.getByTestId('day').first()).toContainText('18:35')
  await button('Aceptar mi plan').click()
  await checkPlan()
  if (testDiary) {
    await button('Inicio').click()
    await button(/^lunes\D+14\b/i).click()
    await button('Alimentación').click()
    await page.getByLabel('Porciones por persona', { exact: true }).fill('1')
    await button('Confirmar porciones').click()
    await expect(page.getByRole('combobox', { name: 'Período del menú' })).toHaveValue('7')
    await button('Agregar comida').click()
    await saveMeal(breakfast, 250)
  }
  await checkVersion([source])
  await button('Cerrar sesión').click()

  await start('Juan', 'Masculino', 'Mejorar resistencia', ['Martes', 'Jueves'])
  await time.fill('16:45')
  await next.click()
  await expect(form.getByRole('radio', { name: '15 min' })).toBeVisible()
  await back.click()
  await expect(form.getByText(cards ? 'Pregunta 11 de 21' : 'Pregunta 6 de 13', { exact: true })).toBeVisible()
  await expect(time).toHaveValue('16:45')

  replace()
  assert.equal((await page.reload({ waitUntil: 'domcontentloaded' })).status(), 200)
  assert.equal(new URL(page.url()).origin, origin)
  await expect(form.getByText('Pregunta 11 de 21', { exact: true })).toBeVisible()
  twelveHour = await time.evaluate(el => el.tagName !== 'INPUT')
  await checkSavedTime()
  await back.click()
  await expect(form.getByRole('checkbox', { checked: true })).toHaveCount(2)
  for (const name of ['Martes', 'Jueves']) {
    await expect(form.getByRole('checkbox', { name })).toBeChecked()
  }
  if (cards) {
    // Volver desde los días (10) hasta las tarjetas de zonas (4) y revisar las respuestas guardadas.
    for (let step = 10; step > 4; step--) await back.click()
    await expect(form.getByRole('checkbox', { name: 'Abdomen', exact: true })).toBeChecked()
    await next.click()
    await expect(form.getByRole('checkbox', { name: 'Mejorar movilidad', exact: true })).toBeChecked()
    await next.click()
    await expect(form.getByRole('radio', { name: 'Mantener el progreso', exact: true })).toBeChecked()
    await next.click()
    await expect(form.getByRole('radio', { name: 'Principiante', exact: true })).toBeChecked()
    await next.click()
    await later.click()
    await later.click()
  }
  await next.click()
  await checkSavedTime()
  await button('Salir').click()
  await button('Entrar como Ana').click()
  await checkPlan(testDiary ? 1 : 0)
  const target = await checkVersion(targets)
  const minor = Number(target.split('.')[1])
  if (minor >= 10) {
    await button('Cerrar').click()
    await checkCoach(minor)
  }
  if (testDiary) {
    await button('Alimentación').click()
    const original = diary.getByRole('button', { name: 'Desayuno · ' + breakfast, exact: true })
    await expect(original).toBeVisible()
    await expect(diary).toContainText('250 kcal')
    await original.click()
    await saveMeal(corrected, 275, true)
    await page.reload()
    await checkPlan(1)
    await button('Inicio').click()
    await button(/^lunes\D+14\b/i).click()
    await button('Alimentación').click()
    await expect(diary.getByRole('button', { name: 'Desayuno · ' + corrected, exact: true })).toBeVisible()
    await expect(diary.getByRole('button')).toHaveCount(1)
    await expect(diary).toContainText('275 kcal')
    await expect(original).toHaveCount(0)
  }
  return target
}

async function verifyVoice(page, origin) {
  await page.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext', 'speechSynthesis', 'SpeechSynthesisUtterance']) {
      Object.defineProperty(window, key, { value: undefined })
    }
    class LocalRecognition {
      static async available({ processLocally }) {
        return processLocally ? 'available' : 'unavailable'
      }
      lang = ''
      processLocally = false
      onstart = null
      onend = null

      start() {
        document.body.dataset.voiceEngine = this.processLocally ? this.lang : 'remoto'
        document.body.dataset.voiceStarts = String(Number(document.body.dataset.voiceStarts ?? 0) + 1)
        window.addEventListener('homegym-test-listening-ended', this.end, { once: true })
        this.onstart?.()
      }
      abort() {
        delete document.body.dataset.voiceEngine
        window.removeEventListener('homegym-test-listening-ended', this.end)
      }
      end = () => {
        this.abort()
        this.onend?.()
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: LocalRecognition })
  })
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  assert.equal((await page.goto(origin, { waitUntil: 'domcontentloaded' })).status(), 200)
  const { button, prepareAna } = questionnaire(page, true)
  await prepareAna()
  await button('Aceptar mi plan').click()
  await button('Entrenamiento').click()
  await button('Empezar entrenamiento').click()
  const body = page.locator('body')
  const enable = button('Activar control por voz')
  const disable = button('Desactivar control por voz')
  const ended = page.getByText(/Terminó la escucha local/)
  async function activate(count) {
    await enable.click()
    await expect(disable).toHaveAttribute('aria-pressed', 'true')
    await expect(body).toHaveAttribute('data-voice-engine', 'es-MX')
    await expect(body).toHaveAttribute('data-voice-starts', String(count))
    await expect(ended).toHaveCount(0)
  }
  await expect(enable).toHaveAttribute('aria-pressed', 'false')
  await expect(body).not.toHaveAttribute('data-voice-engine')
  await activate(1)
  for (const count of [1, 2]) {
    await page.evaluate(() => window.dispatchEvent(new Event('homegym-test-listening-ended')))
    await expect(enable).toHaveAttribute('aria-pressed', 'false')
    await expect(ended).toBeVisible()
    await expect(body).not.toHaveAttribute('data-voice-engine')
    await expect(body).toHaveAttribute('data-voice-starts', String(count))
    await activate(count + 1)
  }
  await button('Guardar y salir').click()
  await expect(page.getByRole('dialog', { name: 'Entrenamiento guiado' })).toBeHidden()
  await expect(body).not.toHaveAttribute('data-voice-engine')
}

async function run(engine, device, previous, current) {
  let files = previous
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0]
    const key = path === '/' ? '/index.html' : path
    const data = files.get(key)
    if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + req.socket.localPort || !data) {
      return res.writeHead(404).end()
    }
    res.writeHead(200, {
      'Content-Type': types[extname(key)],
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'none'",
    })
    res.end(data)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let browser
  try {
    const origin = 'http://127.0.0.1:' + server.address().port
    browser = await engine.launch()
    async function localContext() {
      const context = await browser.newContext({
        ...devices[device], locale: 'es-DO', timezoneId: 'America/Santo_Domingo', serviceWorkers: 'block',
      })
      context.setDefaultTimeout(10000)
      context.setDefaultNavigationTimeout(25000)
      await context.route('**/*', route => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort('blockedbyclient'))
      return context
    }
    const context = await localContext()
    const page = await context.newPage()
    const target = await verify(page, origin, () => { files = current })
    console.log(engine.name(), source, '→', target, '· Juan conserva su horario y Ana mantiene su plan con el lunes ajustado.')
    if (source === '0.14.0') console.log(engine.name(), target, '· El desayuno confirmado antes de actualizar se conserva y su corrección persiste sin duplicados.')
    if (target === '0.15.0') {
      const voice = await localContext()
      await verifyVoice(await voice.newPage(), origin)
      console.log(engine.name(), target, '· Dos ciclos de fin y reactivación de escucha local con un motor de prueba.')
    }
  } finally {
    server.close()
    server.closeAllConnections()
    await browser?.close()
  }
}

const [previous, current] = args.slice(0, 2).map(assets)
for (const [engine, device] of [[chromium, 'Pixel 7'], [webkit, 'iPhone 14']]) {
  try {
    await run(engine, device, previous, current)
  } catch (error) {
    console.error(engine.name(), error)
    process.exitCode = 1
  }
}
