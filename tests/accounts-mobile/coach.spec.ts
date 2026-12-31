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
  const second = await browser.newPage()
  try {
    for (const current of [page, guest]) {
      await current.goto(origin)
      await current.getByText('Entrar al laboratorio').waitFor()
      await current.addScriptTag({ content: script.outputFiles[0].text })
    }
    const token = await page.evaluate(() => kitchenLab.create())
    const invitation = await page.evaluate(() => kitchenLab.inviteBudgetAdmin())
    await guest.evaluate(value => kitchenLab.createSecondFamily(value), invitation)
    await guest.evaluate((value) => kitchenLab.accept(value), token)
    await page.evaluate(() => kitchenLab.authorize(1))
    await guest.evaluate(() => kitchenLab.authorize(1.5))
    await page.goto(origin + '/simulador/')
    const app = page.frameLocator('iframe[title="HomeGym"]')
    await app.getByRole('button', { name: 'Hablar con Sofía' }).click()
    const chat = app.getByRole('dialog')
    await chat.getByText('Presupuesto del coach').click()
    await expect(chat.getByRole('radio', { name: /Robles.*disponibles/ })).toBeChecked()
    const other = chat.getByRole('radio', { name: /Ceibas/ })
    await other.check()
    // El mismo propietario abre la otra familia en un segundo dispositivo.
    // Dejar un borrador sin guardar antes de confirmar el primer cambio.
    await second.goto(origin)
    await second.getByLabel('Cuenta simulada').selectOption('lab-alex')
    await second.getByRole('button', { name: 'Entrar al laboratorio' }).click()
    await second.getByRole('button', { name: 'Hablar con Sofía' }).click()
    const stale = second.getByRole('dialog')
    await stale.getByText('Presupuesto del coach').click()
    await stale.getByRole('radio', { name: /Ceibas/ }).check()
    await stale.getByLabel('Límite general (microdólares)').fill('2300')
    await stale.getByLabel('Límite familiar (microdólares)').fill('700')

    await chat.getByLabel('Límite familiar (microdólares)').fill('500')
    await chat.getByRole('button', { name: 'Guardar límites' }).click()
    await expect(chat.getByText('Límites guardados.')).toBeVisible()
    await expect(other).toBeChecked()
    await expect(chat.getByRole('radio', { name: /Ceibas.*500 disponibles/ })).toBeChecked()
    await chat.getByRole('radio', { name: /Robles/ }).check()
    await expect(chat.getByLabel('Límite familiar (microdólares)')).toHaveValue('1000')

    await stale.getByRole('button', { name: 'Guardar límites' }).click()
    await expect(stale.getByRole('alert')).toContainText('El presupuesto cambió')
    await expect(stale.getByRole('radio')).toHaveCount(0)
    await expect(stale.getByText('Límites guardados.')).toHaveCount(0)
    await stale.getByRole('button', { name: 'Actualizar', exact: true }).click()
    await stale.getByText('Presupuesto del coach').click()
    await expect(stale.getByLabel('Límite general (microdólares)')).toHaveValue('2000')
    await expect(stale.getByRole('radio', { name: /Robles.*1000 disponibles/ })).toBeChecked()
    await stale.getByRole('radio', { name: /Ceibas.*500 disponibles/ }).check()
    await expect(stale.getByLabel('Límite familiar (microdólares)')).toHaveValue('500')
    await chat.getByText('Presupuesto del coach').click()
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
    await expect(guest.getByRole('dialog')).not.toContainText('Presupuesto del coach')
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
    await Promise.all([guest.close(), second.close()])
  }
})
