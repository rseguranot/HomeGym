import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
declare const kitchenLab: typeof import('../integration/kitchen-lab')

test('la memoria del coach es privada y el límite conserva el plan', async ({
  page,
  browser,
  browserName,
}) => {
  const origin = 'http://127.0.0.1:' + (browserName === 'webkit' ? 4200 : 4199)
  const script = await build({
    entryPoints: ['tests/integration/kitchen-lab.ts'],
    bundle: true,
    format: 'iife',
    globalName: 'kitchenLab',
    write: false,
    define: { 'import.meta.env': JSON.stringify({ MODE: 'lab' }) },
  })
  const guest = await browser.newPage()
  try {
    for (const current of [page, guest]) {
      await current.goto(origin)
      await current.getByText('Entrar al laboratorio').waitFor()
      await current.addScriptTag({ content: script.outputFiles[0].text })
    }
    const token = await page.evaluate(() => kitchenLab.create())
    await guest.evaluate((value) => kitchenLab.accept(value), token)
    await page.evaluate(() => kitchenLab.authorize(1))
    await guest.evaluate(() => kitchenLab.authorize(1.5))
    await page.goto(origin + '/simulador/')
    const app = page.frameLocator('iframe[title="HomeGym"]')
    await app.getByRole('button', { name: 'Hablar con Sofía' }).click()
    const chat = app.getByRole('dialog')
    await chat.getByText('Memoria privada (0)').click()
    const note = chat.getByLabel('Nota para el coach')
    await note.fill('Prefiero respuestas breves')
    await chat.getByRole('button', { name: 'Guardar recuerdo' }).click()
    await expect(chat).toContainText('Memoria privada (1)')
    await chat.getByRole('button', { name: 'Corregir' }).click()
    await note.fill('En pocas palabras')
    await chat.getByRole('button', { name: 'Guardar corrección' }).click()
    await expect(chat).toContainText('En pocas palabras')
    await guest.reload()
    await guest.getByRole('button', { name: 'Hablar con Sofía' }).click()
    await expect(guest.getByRole('dialog')).toContainText('Memoria privada (0)')
    await expect(guest.getByRole('dialog')).not.toContainText('En pocas palabras')
    for (let i = 0; i < 10; i++) {
      const question = chat.getByLabel('Pregunta sobre tu plan')
      await question.fill('¿Cuántas sesiones tengo esta semana?')
      await chat.getByRole('button', { name: 'Consultar', exact: true }).click()
      if (i < 9) await expect(question).toHaveValue('')
      await expect(chat.getByRole('status')).toContainText('sesiones')
    }
    await expect(chat).toContainText('Consultas en pausa')
    await chat.getByRole('button', { name: 'Olvidar' }).click()
    await expect(chat).toContainText('Memoria privada (0)')
    await chat.getByRole('button', { name: 'Ver menú' }).click()
    await expect(
      app.getByRole('list', { name: 'Comidas del día' }).getByRole('listitem'),
    ).toHaveCount(5)
  } finally {
    await guest.close()
  }
})
