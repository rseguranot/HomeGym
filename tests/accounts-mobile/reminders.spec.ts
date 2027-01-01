import { expect, test, type Page } from '@playwright/test'
import { selectTime } from '../time-field'
import { prepareJulia } from './julia-plan'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const reminders = (page: Page) => page.getByRole('dialog', { name: 'Mis recordatorios' })

async function openReminders(page: Page) {
  await button(page, 'Entrar al laboratorio').click()
  await button(page, 'Mis recordatorios').click()
  return reminders(page)
}

test('al perder el acuse del silencio se conserva el horario que guardó después el otro equipo', async ({
  page, browser, browserName, request,
}) => {
  // En estos servidores la prueba de sincronización de rutinas usa únicamente a Alex.
  const origin = 'http://127.0.0.1:' + (browserName === 'webkit' ? 4194 : 4193)
  const { admin } = await prepareJulia(request, origin)
  const read = async () => (await admin({ type: 'readReminders' })).reminders!
  const initial = await read()
  const phone = await browser.newPage({ timezoneId: 'America/Santo_Domingo' })
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  try {
    for (const device of [page, phone]) {
      await device.goto(origin)
      await device.getByLabel('Cuenta simulada').selectOption('lab-julia')
    }
    await page.bringToFront()
    const first = await openReminders(page)
    await first.locator('summary').filter({ hasText: 'Horas de silencio' }).click()
    await first.getByRole('switch', { name: 'Silencio activado' }).check()
    await selectTime(first, 'Desde', '10', '15', 'PM')
    await selectTime(first, 'Hasta', '6', '45', 'AM')
    await expect(first.getByText('10:15 PM – 6:45 AM')).toBeVisible()

    // El laboratorio guarda los cambios. Se interrumpe la respuesta al navegador.
    // La primera comprobación espera al segundo equipo y la siguiente se pierde.
    let check: 'hold' | 'drop' | undefined
    let verifying = false
    const writes: number[] = []
    await page.route(origin + '/account', async route => {
      const req = route.request()
      if (req.method() !== 'POST') return route.continue()
      const command = req.postDataJSON()
      if (command.type === 'saveReminders') {
        writes.push(command.revision)
        await expect(await route.fetch({ maxRetries: 0 })).toBeOK()
        check = writes.length === 1 ? 'hold' : 'drop'
        return route.abort('failed')
      }
      if (command.type === 'readReminders' && check) {
        const action = check
        check = undefined
        if (action === 'drop') return route.abort('failed')
        verifying = true
        await wait
      }
      await route.continue()
    })
    await button(page, 'Guardar avisos').click()
    await expect.poll(() => verifying).toBe(true)
    await expect(button(page, 'Guardar avisos')).toBeDisabled()
    expect(await read()).toEqual({
      revision: initial.revision + 1,
      preferences: { ...initial.preferences, quietHours: { start: '22:15', end: '06:45' } },
    })

    const second = await openReminders(phone)
    await expect(second.getByText('10:15 PM – 6:45 AM')).toBeVisible()
    await second.locator('summary').filter({ hasText: 'Horas de silencio' }).click()
    await selectTime(second, 'Desde', '12', '00', 'AM')
    await selectTime(second, 'Hasta', '12', '00', 'PM')
    await second.getByRole('checkbox', { name: 'Entrenamiento', exact: true }).uncheck()
    await button(phone, 'Guardar avisos').click()
    await expect(second).toBeHidden()
    const latest = await read()
    expect(latest).toEqual({
      revision: initial.revision + 2,
      preferences: { ...initial.preferences, workout: false, quietHours: { start: '00:00', end: '12:00' } },
    })

    await expect(button(page, 'Guardar avisos')).toBeDisabled()
    release()
    await expect(first.getByRole('alert')).toContainText('No pudimos confirmar los cambios')
    await expect(first.getByText('10:15 PM – 6:45 AM')).toBeVisible()
    await button(page, 'Cerrar').click()
    await button(page, 'Mis recordatorios').click()
    await expect(first.getByText('12:00 AM – 12:00 PM')).toBeVisible()
    await expect(first.getByRole('checkbox', { name: 'Entrenamiento', exact: true })).not.toBeChecked()
    await first.locator('summary').filter({ hasText: 'Horas de silencio' }).click()
    await expect(first.getByLabel('Desde · AM o PM')).toHaveValue('AM')
    await expect(first.getByLabel('Hasta · AM o PM')).toHaveValue('PM')
    expect(writes).toEqual([initial.revision])
    expect(await read()).toEqual(latest)

    await test.step('Si también falla la comprobación, consultar otra vez recupera el horario sin reescribirlo', async () => {
      await selectTime(first, 'Desde', '11', '55', 'PM')
      await selectTime(first, 'Hasta', '6', '15', 'AM')
      await button(page, 'Guardar avisos').click()
      await expect(first.getByRole('alert')).toContainText('No pudimos confirmar los cambios')
      await button(page, 'Cerrar').click()
      const retry = button(page, 'Volver a consultar mis recordatorios')
      await retry.click()
      await expect(retry).toBeHidden()
      await button(page, 'Mis recordatorios').click()
      await expect(first.getByText('11:55 PM – 6:15 AM')).toBeVisible()
      await expect(first.getByRole('alert')).toHaveCount(0)
      expect(writes).toEqual([initial.revision, latest.revision])
      expect(await read()).toEqual({
        revision: latest.revision + 1,
        preferences: { ...latest.preferences, quietHours: { start: '23:55', end: '06:15' } },
      })
    })
  } finally {
    release()
    await phone.close()
  }
})
