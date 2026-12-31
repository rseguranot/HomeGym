import { expect, test, type Locator, type Page } from '@playwright/test'
import { selectTime } from '../time-field'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

function button(scope: Page | Locator, name: string) {
  return scope.getByRole('button', { name, exact: true })
}

function home(page: Page) {
  return page.getByRole('link', { name: 'Inicio', exact: true }).or(button(page, 'Inicio'))
}

async function expectCalendar(page: Page, profile: 'Ana' | 'Juan') {
  await expect(home(page)).toBeVisible()
  await expect(page.getByText(new RegExp(`Hola,\\s*${profile}\\b`, 'i'))).toBeVisible()
  await expect(button(page, 'Aceptar mi plan')).toHaveCount(0)
}

async function logout(page: Page) {
  await button(page, 'Mi perfil').click()
  await button(page.getByRole('dialog'), 'Cerrar sesión').click()
}

async function fillQuestionnaire(page: Page, profile: 'Ana' | 'Juan') {
  const ana = profile === 'Ana'
  await button(page, `Entrar como ${profile}`).click()
  const form = page.getByRole('form', { name: 'Cuestionario inicial' })
  const age = form.getByRole('spinbutton', { name: 'Edad ficticia en años' })
  const next = button(form, 'Continuar')
  const later = button(form, 'Responder después')
  const back = button(form, 'Atrás')
  const checkbox = (name: string) => form.getByRole('checkbox', { name, exact: true })
  const radio = (name: string) => form.getByRole('radio', { name, exact: true })
  async function choose(name: string) {
    await radio(name).check()
    await next.click()
  }

  await expect(age).toHaveValue('')
  await age.fill(ana ? '28' : '15')
  await next.click()
  await choose(ana ? 'Femenino' : 'Masculino')
  await expect(form.getByText(ana ? /Soy Sofía/ : /Soy Leo/)).toBeVisible()
  await expect(radio('Bajar de peso')).toHaveCount(ana ? 1 : 0)
  await choose(ana ? 'Ganar fuerza' : 'Mejorar resistencia')
  await expect(checkbox('Abdomen')).toBeVisible()
  await later.click()
  await expect(checkbox('Mejorar movilidad')).toBeVisible()
  await later.click()
  await expect(radio('Mantener el progreso')).toBeVisible()
  await expect(radio('Definición muscular')).toHaveCount(ana ? 1 : 0)
  await later.click()
  await choose('Principiante')
  if (ana) {
    await expect(form.getByRole('spinbutton', { name: /peso/i })).toBeVisible()
    await later.click()
    await expect(form.getByRole('spinbutton', { name: /estatura/i })).toBeVisible()
    await later.click()
  }
  const days = ana ? ['Lunes', 'Miércoles', 'Viernes'] : ['Martes', 'Jueves']
  for (const day of days) await checkbox(day).check()

  if (ana) {
    await button(form, 'Salir').click()
    await button(page, 'Entrar como Ana').click()
    await expect(form.getByRole('heading')).toHaveText('¿Qué días quieres entrenar?')
    for (const day of days) await expect(checkbox(day)).toBeChecked()
  }

  await next.click()
  await selectTime(form, 'Hora de entrenamiento', ana ? '7' : '4', ana ? '05' : '45', ana ? 'AM' : 'PM')
  await next.click()
  await choose(ana ? '20 min' : '15 min')
  await choose('Casa')
  const weights = checkbox('Pesas de mano (mancuernas)')
  await weights.check()
  await checkbox('Sin equipo').check()
  await expect(weights).not.toBeChecked()
  await expect(checkbox('Máquinas')).toHaveCount(0)
  await next.click()
  await expect(checkbox('Silla estable')).toBeVisible()
  await later.click()
  await checkbox('Sin saltos').check()
  await next.click()
  await choose(ana ? 'Vegetariana' : 'Variada')
  await checkbox('Ninguna').check()
  await next.click()
  if (ana) {
    await later.click()
  } else {
    await button(form, 'Frutas').click()
    await form.getByRole('group', { name: 'Frutas', exact: true }).getByText('lechosa', { exact: true }).click()
    await expect(checkbox('Evitar lechosa')).toBeChecked()
    await back.click()
    await expect(checkbox('Ninguna')).toBeChecked()
    await next.click()
    await button(form, 'Frutas').click()
    await expect(checkbox('Evitar lechosa')).toBeChecked()
    await next.click()
  }
  await choose(ana ? 'Dame ánimo' : 'Explícame por qué')
  if (ana) {
    await checkbox('Que me expliques por qué').check()
    await expect(checkbox('Que me des ánimo')).toHaveCount(0)
    await button(form, 'Salir').click()
    await button(page, 'Entrar como Ana').click()
    await expect(checkbox('Que me expliques por qué')).toBeChecked()
    await expect(checkbox('Que me retes')).not.toBeChecked()
    await back.click()
    await expect(radio('Dame ánimo')).toBeChecked()
    await next.click()
    await expect(checkbox('Que me expliques por qué')).toBeChecked()
  }
  await button(form, 'Ver mi plan').click()
  await expect(page.getByTestId('day')).toHaveCount(7)
  await expect(home(page)).toHaveCount(0)
}

test.beforeEach(async ({ page }) => {
  // El primer entrenamiento de Ana coincide con el día de apertura del calendario.
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'))
  await page.goto('/')
})

test('rechaza la cuenta equivocada sin consumir la invitación y cierra otras pestañas', async ({
  page,
  context,
}) => {
  await page.getByText('Probar una invitación incorrecta').click()
  await button(page, 'Usar la invitación de Ana como Juan').click()
  await expect(page.getByRole('alert')).toContainText('El correo no coincide')
  await button(page, 'Entrar como Ana').click()
  await expect(page.getByRole('spinbutton')).toBeVisible()
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.getByRole('spinbutton')).toBeVisible()
  await logout(other)
  await expect(button(page, 'Entrar como Ana')).toBeVisible()
  await expect(page.getByRole('spinbutton')).toHaveCount(0)
})

test('bloquea el ingreso a los 14 años y permite corregir la edad sin cambiar de perfil', async ({
  page,
}) => {
  await button(page, 'Entrar como Juan').click()
  const form = page.getByRole('form', { name: 'Cuestionario inicial' })
  const age = form.getByRole('spinbutton')
  await age.fill('14')
  await button(form, 'Continuar').click()
  await expect(form.getByRole('alert')).toContainText('al menos 15 años')
  await expect(age).toBeFocused()
  await age.fill('15')
  await button(form, 'Continuar').click()
  await expect(form.getByRole('radio', { name: 'Masculino' })).toBeVisible()
})

test('reanuda el cuestionario, ajusta solo el lunes y conserva la semana al activar y recargar', async ({
  page,
}) => {
  await fillQuestionnaire(page, 'Ana')
  const days = page.getByTestId('day')
  const monday = days.nth(0)
  const dialog = page.getByRole('dialog')
  await expect(days.filter({ hasText: '7:05 AM' })).toHaveCount(3)
  await expect(monday).toContainText('7:05 AM')
  await expect(monday).toContainText('Huevos con tomate')
  const original = await days.allTextContents()
  const adjusted = original[0]!.replace('7:05 AM', '6:30 PM')
  const unchanged = original.slice(1)

  await button(page, 'Hacer ajustes').click()
  await selectTime(dialog, 'Nueva hora', '6', '30', 'PM')
  await button(dialog, 'Guardar horario').click()
  await expect(dialog).toBeHidden()
  await expect(days).toHaveText([adjusted, ...unchanged])

  await button(page, 'Hablar con mi coach').click()
  await button(dialog, 'Cambiar desayuno').click()
  await expect(button(dialog, 'Confirmar cambio')).toBeVisible()
  const proposed = dialog.getByRole('combobox', { name: 'Te propongo' })
  await expect(proposed.locator('option:checked')).toHaveText('Avena con manzana')
  await expect(dialog).toContainText('avena · manzana · canela')
  await expect(days).toHaveText([adjusted, ...unchanged])
  await button(dialog, 'Confirmar cambio').click()
  await expect(dialog).toBeHidden()
  const reviewed = [adjusted.replace('Huevos con tomate', 'Avena con manzana'), ...unchanged]
  await expect(days).toHaveText(reviewed)
  await page.reload()
  await expect(days).toHaveText(reviewed)
  await expect(home(page)).toHaveCount(0)

  await button(page, 'Aceptar mi plan').click()
  await expectCalendar(page, 'Ana')
  await page.reload()
  await expectCalendar(page, 'Ana')
  await expect(page.getByText(/6:30 PM/)).toBeVisible()
  await expect(page.getByText(/Avena con manzana/i)).toBeVisible()
  await page.getByRole('button', { name: /miércoles|(?:^|\D)16(?!\d)/i }).click()
  await expect(page.getByText(/7:05 AM/)).toBeVisible()
  await page.getByRole('button', { name: /lunes|(?:^|\D)14(?!\d)/i }).click()
  await expect(page.getByText(/6:30 PM/)).toBeVisible()
})

test('mantiene dos semanas y dos cuestionarios separados en el mismo navegador', async ({ page }) => {
  await fillQuestionnaire(page, 'Ana')
  await expect(page.getByTestId('day').nth(2)).toContainText('Merienda de la mañana · Lechosa')
  await button(page, 'Aceptar mi plan').click()
  await expectCalendar(page, 'Ana')
  await logout(page)
  await fillQuestionnaire(page, 'Juan')
  const days = page.getByTestId('day')
  await expect(days.filter({ hasText: '4:45 PM' })).toHaveCount(2)
  await expect(days.filter({ hasText: '7:05 AM' })).toHaveCount(0)
  await expect(days.filter({ hasText: /lechosa/i })).toHaveCount(0)
  await expect(days.nth(2)).toContainText('Merienda de la mañana · Guineo maduro')
  await button(page, 'Aceptar mi plan').click()
  await expectCalendar(page, 'Juan')
  await logout(page)
  await button(page, 'Entrar como Ana').click()
  await expectCalendar(page, 'Ana')
  await expect(page.getByText(/7:05 AM/)).toBeVisible()
  await expect(page.getByText(/4:45 PM/)).toHaveCount(0)
})
