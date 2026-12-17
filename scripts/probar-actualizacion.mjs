// node scripts/probar-actualizacion.mjs private/web07 private/web08
// node scripts/probar-actualizacion.mjs private/web08 dist --desde-08
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, relative, resolve } from 'node:path'
import { chromium, devices, expect, webkit } from '@playwright/test'

const args = process.argv.slice(2)
const from08 = args[2] === '--desde-08'
assert.equal(args.length, from08 ? 3 : 2, 'Uso: node scripts/probar-actualizacion.mjs origen destino [--desde-08]')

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

async function verify(page, origin, replace) {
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
    if (from08) {
      await answer('checkbox', 'Abdomen', 'Mejorar movilidad')
      await answer('radio', 'Mantener el progreso')
    }
    await answer('radio', 'Principiante')
    if (from08) {
      await later.click() // Peso
      await later.click() // Estatura
    }
    for (const name of days) await form.getByRole('checkbox', { name, exact: true }).check()
    await next.click()
  }
  async function checkPlan() {
    await expect(page.getByRole('heading', { name: /Hola,\s*Ana/i })).toBeVisible()
    await button(/^lunes\D+14\b/i).click()
    await expect(button(/18:35.*Ver rutina/i)).toBeVisible()
    await button(/^miércoles\D+16\b/i).click()
    await expect(button(/07:05.*Ver rutina/i)).toBeVisible()
    await button('Progreso').click()
    await expect(page.getByText('3 sesiones previstas', { exact: true })).toBeVisible()
    await expect(page.getByText('0 de 35 comidas registradas', { exact: true })).toBeVisible()
  }

  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  assert.equal((await page.goto(origin)).status(), 200)
  await start('Ana', 'Femenino', 'Ganar fuerza', ['Lunes', 'Miércoles', 'Viernes'])
  await time.fill('07:05')
  await next.click()
  await answer('radio', '20 min', 'Casa')
  await answer('checkbox', 'Sin equipo')
  if (from08) await answer('checkbox', 'Silla estable')
  await answer('checkbox', 'Sin saltos')
  await answer('radio', 'Vegetariana')
  await answer('checkbox', 'Ninguna')
  if (from08) await later.click() // Alimentos que prefiere evitar
  await form.getByRole('radio', { name: 'Dame ánimo' }).check()
  if (from08) {
    await next.click()
    await form.getByRole('checkbox', { name: 'Que me expliques por qué' }).check()
  }
  await button('Ver mi plan').click()
  // El ajuste manual permite detectar una regeneración a partir de las respuestas.
  await button('Hacer ajustes').click()
  await page.getByLabel('Nueva hora').fill('18:35')
  await button('Guardar horario').click()
  await expect(page.getByTestId('day').first()).toContainText('18:35')
  await button('Aceptar mi plan').click()
  await checkPlan()
  await button('Mi perfil').click()
  if (from08) await expect(page.getByText('HomeGym 0.8.0 · Simulación local', { exact: true })).toBeVisible()
  await button('Cerrar sesión').click()

  await start('Juan', 'Masculino', 'Mejorar resistencia', ['Martes', 'Jueves'])
  await time.fill('16:45')
  await next.click()
  await expect(form.getByRole('radio', { name: '15 min' })).toBeVisible()
  await back.click()
  await expect(form.getByText(from08 ? 'Pregunta 11 de 21' : 'Pregunta 6 de 13', { exact: true })).toBeVisible()
  await expect(time).toHaveValue('16:45')

  replace()
  assert.equal((await page.reload()).status(), 200)
  assert.equal(new URL(page.url()).origin, origin)
  await expect(form.getByText('Pregunta 11 de 21', { exact: true })).toBeVisible()
  await expect(time).toHaveValue('16:45')
  await back.click()
  await expect(form.getByRole('checkbox', { checked: true })).toHaveCount(2)
  for (const name of ['Martes', 'Jueves']) {
    await expect(form.getByRole('checkbox', { name })).toBeChecked()
  }
  if (from08) {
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
  await expect(time).toHaveValue('16:45')
  await button('Salir').click()
  await button('Entrar como Ana').click()
  await checkPlan()
  if (from08) {
    await button('Mi perfil').click()
    await expect(page.getByText('HomeGym 0.9.0 · Simulación local', { exact: true })).toBeVisible()
  }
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
    const context = await browser.newContext({
      ...devices[device], locale: 'es-DO', timezoneId: 'America/Santo_Domingo', serviceWorkers: 'block',
    })
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort('blockedbyclient'))
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await verify(page, origin, () => { files = current })
    console.log(engine.name(), '· Juan conserva su horario y Ana mantiene su plan con el lunes ajustado.')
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
