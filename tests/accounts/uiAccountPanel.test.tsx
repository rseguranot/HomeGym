// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AccountCommand, AccountResult, AccountView } from '../../src/contracts/accounts'
import { AccountPanel } from '../../src/ui/accounts/AccountPanel'

// jsdom aún no implementa los métodos nativos que utiliza el modal de E1.
const dialog = HTMLDialogElement.prototype
const needsDialog = !dialog.showModal
beforeAll(() => {
  if (needsDialog) {
    dialog.showModal = function () { this.open = true }
    dialog.close = function () { this.open = false }
  }
})
afterAll(() => {
  if (needsDialog) {
    Reflect.deleteProperty(dialog, 'showModal')
    Reflect.deleteProperty(dialog, 'close')
  }
})
afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const visitor: AccountView = { status: 'invitedOnly', name: 'Eva', email: 'eva@example.test' }
const family: NonNullable<AccountView['family']> = {
  id: 'familia', name: 'Los Andes',
  households: [{ id: 'home1', name: 'Centro' }, { id: 'home2', name: 'Norte' }],
  members: [
    { id: 'ana', name: 'Ana', role: 'admin', householdId: 'home1' },
    { id: 'juan', name: 'Juan', role: 'member', householdId: 'home2' },
  ],
}
const admin: AccountView = {
  name: 'Ana', email: 'ana@example.test', role: 'admin', status: 'active', family,
  invitations: [{ id: 'pending', email: 'mar@example.test', expiresAt: 1924992000000, role: 'member' }],
}
const owner: AccountView = {
  ...admin, role: 'owner',
  recoveries: [{ id: 'req-1', previousEmail: 'anterior@example.test', newEmail: 'nuevo@example.test' }],
}
const member: AccountView = {
  name: 'Juan', email: 'juan@example.test', status: 'active', role: 'member', family, age: 25,
}

function mount(view: AccountView, token?: string) {
  const send = vi.fn<(cmd: AccountCommand) => Promise<AccountResult>>().mockResolvedValue({ view })
  const logout = vi.fn()
  const props = { send, logout, ...(token ? { token } : {}) }
  const { rerender } = render(<AccountPanel {...props} view={view} />)
  return { send, logout, update: (next: AccountView) => rerender(<AccountPanel {...props} view={next} />) }
}

const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } })
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

describe('Acceso a la familia', () => {
  it('acepta el enlace solo con edad válida, evita reenvíos y mantiene privada la credencial', async () => {
    const token = 'invitacion-de-prueba-no-publicar-en-pantalla'
    const { send, logout } = mount(visitor, token)
    const age = screen.getByRole('spinbutton')
    for (const value of ['', '14', '20.5', '111']) {
      fireEvent.change(age, { target: { value } })
      click('Aceptar invitación')
      expect(screen.getByRole('alert')).toHaveTextContent('15 a 110')
      expect(age).toHaveFocus()
      expect(age).toHaveAccessibleDescription(/15 a 110/)
    }
    expect(send).not.toHaveBeenCalled()
    let reject!: () => void
    send.mockReturnValueOnce(new Promise((_, fail) => { reject = () => fail(new Error(token)) }))
    fireEvent.change(age, { target: { value: '15' } })
    click('Aceptar invitación')
    expect(button('Aceptar invitación')).toBeDisabled()
    click('Aceptar invitación')
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'acceptInvite', token, age: 15 })
    await act(async () => { reject() })
    expect(screen.getByRole('alert')).toHaveTextContent('cuenta de Google')
    expect(document.body.innerHTML).not.toContain(token)
    expect(button('Aceptar invitación')).toBeEnabled()
    click('Cambiar de cuenta')
    expect(logout).toHaveBeenCalledOnce()
  })

  it('requiere una nueva invitación para volver y conserva el acceso al historial propio', () => {
    const { update } = mount(visitor)
    expect(screen.queryByText('Aceptar invitación')).not.toBeInTheDocument()
    expect(screen.queryByText('Descargar mi historial')).not.toBeInTheDocument()
    update({ ...member, status: 'inactive' })
    expect(screen.getByText(/abre una nueva invitación/)).toBeVisible()
    expect(screen.queryByText('Los Andes')).not.toBeInTheDocument()
    expect(button('Descargar mi historial')).toBeEnabled()
    expect(screen.queryByText('Salir de la familia')).not.toBeInTheDocument()
  })

  it('reutiliza la edad guardada para volver al grupo y deja de ofrecer el enlace al activar la cuenta', async () => {
    const { send, update } = mount({ ...member, status: 'inactive' }, 'nueva-invitacion')
    expect(screen.getByRole('spinbutton')).toHaveValue(25)
    expect(screen.getByRole('spinbutton')).toHaveAttribute('readonly')
    send.mockResolvedValueOnce({ view: member })
    await act(async () => { click('Aceptar invitación') })
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'acceptInvite', token: 'nueva-invitacion', age: 25 })
    update(member)
    expect(screen.queryByText('Aceptar invitación')).not.toBeInTheDocument()
  })

  it('si una cuenta con acceso abre otro enlace, ofrece cambiar de cuenta sin consumirlo', () => {
    const { send, logout } = mount(admin, 'enlace-ajeno')
    expect(screen.queryByText('Aceptar invitación')).not.toBeInTheDocument()
    expect(screen.queryByText('Cerrar sesión')).not.toBeInTheDocument()
    click('Cambiar de cuenta')
    expect(logout).toHaveBeenCalledOnce()
    expect(send).not.toHaveBeenCalled()
  })

  it.each(['invitedOnly', 'inactive', 'needsFamily'] as const)(
    'mantiene el cierre de sesión sin familia en el estado %s',
    status => {
      const view = status === 'invitedOnly' ? visitor : { ...visitor, role: 'admin' as const, status }
      const { send, logout } = mount(view, 'invitacion')
      click('Cerrar sesión')
      expect(logout).toHaveBeenCalledOnce()
      expect(send).not.toHaveBeenCalled()
    },
  )

  it.each(['owner', 'admin'] as const)('permite crear familia a %s sin exigir edad adicional', async role => {
    const { send } = mount({ ...visitor, role, status: 'needsFamily' })
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    fill('Nombre de la familia', '  Los Andes  ')
    fill('Nombre del primer hogar', '  Norte  ')
    click('Crear familia')
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'createFamily', name: 'Los Andes', household: 'Norte' })
    await waitFor(() => expect(button('Crear familia')).toBeEnabled())
  })
})

describe('Administración de grupos y hogares', () => {
  it('limita a cinco integrantes entre todos los hogares y deja independiente la invitación administrativa', () => {
    const full = { ...family, members: [...family.members, ...['Sol', 'Mar', 'Luz'].map(name =>
      ({ id: name, name, role: 'member' as const, householdId: 'home1' }))] }
    const { update } = mount({ ...admin, family: full })
    expect(screen.getByText('5 de 5 cupos ocupados')).toBeVisible()
    expect(button('Invitar familiar')).toBeDisabled()
    expect(screen.queryByText('Invitar administrador')).not.toBeInTheDocument()
    update({ ...owner, family: full })
    expect(button('Invitar administrador')).toBeEnabled()
    expect(button('Invitar familiar')).toBeDisabled()
  })

  it('genera un enlace con solo el fragmento de invitación, sin credenciales de una sesión anterior', async () => {
    const copy = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText: copy } })
    window.history.replaceState(null, '', '/app/?code=sesion-privada#token-anterior')
    const { send } = mount(admin)
    send.mockResolvedValueOnce({ view: admin, invitationToken: 'enlace-unico' })
    click('Invitar familiar')
    fill('Correo de Google', 'EVA@example.test')
    fill('Hogar', 'home2')
    click('Crear invitación')
    await screen.findByRole('dialog', { name: 'Invitación creada' })
    expect(send).toHaveBeenCalledExactlyOnceWith({
      type: 'invite', email: 'eva@example.test', householdId: 'home2', role: 'member',
    })
    expect(copy).not.toHaveBeenCalled()
    click('Copiar enlace')
    await screen.findByText('Enlace copiado.')
    expect(copy).toHaveBeenCalledExactlyOnceWith(window.location.origin + '/app/#invite=enlace-unico')
    expect(document.body.innerHTML).not.toContain('enlace-unico')
  })

  it('invita a un administrador sin hogar y descarta el enlace al cambiar de perfil', async () => {
    vi.stubGlobal('navigator', {})
    const { send, update } = mount(owner)
    send.mockResolvedValueOnce({ view: owner, invitationToken: 'prueba-local' })
    click('Invitar administrador')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    fill('Correo de Google', 'eva@example.test')
    click('Crear invitación')
    await screen.findByRole('dialog', { name: 'Invitación creada' })
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'invite', role: 'admin', email: 'eva@example.test' })
    click('Copiar enlace')
    const manual = await screen.findByRole('textbox', { name: /copia el enlace/ })
    expect(manual).toHaveValue(window.location.origin + '/#invite=prueba-local')
    update(member)
    expect(document.body.innerHTML).not.toContain('prueba-local')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('crea hogares, mueve por identificador y revoca únicamente tras confirmar', async () => {
    const { send } = mount(admin)
    click('Agregar hogar')
    fill('Nombre del hogar', ' Sur ')
    click('Guardar hogar')
    await closed()
    expect(send).toHaveBeenLastCalledWith({ type: 'addHousehold', name: 'Sur' })
    click('Cambiar de hogar a Juan')
    expect(button('Guardar cambio')).toBeDisabled()
    expect(within(screen.getByRole('dialog')).queryByRole('option', { name: 'Norte' })).not.toBeInTheDocument()
    fill('Nuevo hogar', 'home1')
    click('Guardar cambio')
    await closed()
    expect(send).toHaveBeenLastCalledWith({ type: 'move', memberId: 'juan', householdId: 'home1' })
    click('Revocar invitación de mar@example.test')
    click('Cancelar')
    expect(send).toHaveBeenCalledTimes(2)
    click('Revocar invitación de mar@example.test')
    click('Confirmar revocación')
    await closed()
    expect(send).toHaveBeenLastCalledWith({ type: 'revoke', invitationId: 'pending' })
  })

  it('omite las acciones y datos administrativos para un miembro', () => {
    mount({ ...member, invitations: owner.invitations!, recoveries: owner.recoveries! })
    expect(screen.getByText('Los Andes')).toBeVisible()
    expect(screen.queryByText(/Invitar |Agregar hogar|Cambiar de hogar|Crear familia|Revocar/)).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('anterior@example.test')
    expect(document.body.textContent).not.toContain('mar@example.test')
  })
})

describe('Recuperación, descarga, salida y borrado', () => {
  it('evita que el administrador deje otros integrantes sin responsable', async () => {
    const { send, update } = mount(admin)
    expect(button('Salir de la familia')).toBeDisabled()
    expect(button('Eliminar mi cuenta')).toBeDisabled()
    expect(button('Descargar mi historial')).toBeEnabled()
    update({ ...admin, family: { ...family, members: family.members.slice(0, 1) } })
    expect(button('Eliminar mi cuenta')).toBeEnabled()
    click('Salir de la familia')
    expect(screen.getByText(/Se cancelarán las invitaciones/)).toBeVisible()
    click('Confirmar salida')
    await closed()
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'leave', confirm: true })
  })

  it('reserva la salida y el borrado para cuentas distintas de la propietaria', () => {
    mount(owner)
    expect(screen.queryByText('Salir de la familia')).not.toBeInTheDocument()
    expect(screen.queryByText('Eliminar mi cuenta')).not.toBeInTheDocument()
    expect(screen.queryByText('Cerrar sesión')).not.toBeInTheDocument()
  })

  it('la solicitud desde una cuenta nueva informa de la revisión externa', async () => {
    const { send } = mount({ ...visitor, recoveryAvailable: true })
    click('Recuperar mi cuenta')
    expect(screen.getByText(/verificar tu identidad fuera de HomeGym/)).toBeVisible()
    fill('Correo anterior de Google', 'ANTERIOR@example.test')
    click('Solicitar recuperación')
    await closed()
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'requestRecovery', previousEmail: 'anterior@example.test' })
    expect(screen.getByRole('status')).toHaveTextContent('Solicitud enviada')
  })

  it('solo el propietario puede aprobar la vinculación tras comprobar la identidad', async () => {
    const { send, update } = mount({ ...admin, recoveryAvailable: true, recoveries: owner.recoveries! })
    expect(screen.queryByText(/Revisar recuperación/)).not.toBeInTheDocument()
    update({ ...owner, recoveryAvailable: true })
    click('Revisar recuperación de anterior@example.test')
    expect(screen.getByText(/Cuenta nueva · nuevo@example.test/)).toBeVisible()
    expect(button('Aprobar recuperación')).toBeDisabled()
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: /Verifiqué la identidad/ }))
    click('Aprobar recuperación')
    await closed()
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'approveRecovery', requestId: 'req-1', identityChecked: true })
  })

  it('mantiene disponible la invitación normal y cierra el formulario al apagar la recuperación cruzada', () => {
    const { send, update } = mount({ ...visitor, recoveryAvailable: true })
    click('Recuperar mi cuenta')
    expect(screen.getByRole('dialog')).toBeVisible()
    update(visitor)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Recuperar mi cuenta' })).not.toBeInTheDocument()
    expect(screen.getByText(/Abre el enlace de invitación/)).toBeVisible()
    update(owner)
    expect(screen.queryByText(/Revisar recuperación/)).not.toBeInTheDocument()
    expect(button('Invitar administrador')).toBeEnabled()
    expect(send).not.toHaveBeenCalled()
  })

  it('recarga la cuenta tras la aprobación externa sin generar otra solicitud', async () => {
    const { send, update } = mount(visitor)
    send.mockResolvedValueOnce({ view: member })
    await act(async () => { click('Actualizar mi cuenta') })
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'view' })
    update(member)
    expect(screen.getByText('Los Andes')).toBeVisible()
    expect(screen.queryByText('Recuperar mi cuenta')).not.toBeInTheDocument()
  })

  it.each([member, admin, owner, { ...visitor, role: 'owner' as const, status: 'needsFamily' as const }])(
    'descarga el historial propio de $role en estado $status y libera el enlace local',
    async view => {
      const { send } = mount(view)
      const exported = { sesiones: ['ejemplo privado'] }
      send.mockResolvedValueOnce({ view, exported })
      const create = vi.fn<typeof URL.createObjectURL>(() => 'blob:solo-prueba')
      const revoke = vi.fn()
      vi.stubGlobal('URL', class extends URL {
        static createObjectURL = create
        static revokeObjectURL = revoke
      })
      const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe('homegym-historial.json')
        expect(this.href).toBe('blob:solo-prueba')
      })
      click('Descargar mi historial')
      await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:solo-prueba'))
      expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'export' })
      expect(download).toHaveBeenCalledOnce()
      const blob = create.mock.calls[0]![0] as Blob
      expect(JSON.parse(await blob.text())).toEqual(exported)
      expect(document.body.textContent).not.toContain('ejemplo privado')
    },
  )

  it('separa la salida con historial de la eliminación permanente y permite cancelar ambas', async () => {
    const { send, logout } = mount(member)
    click('Salir de la familia')
    expect(screen.getByText(/Tu historial se conservará/)).toBeVisible()
    click('Cancelar')
    click('Eliminar mi cuenta')
    expect(button('Eliminar definitivamente')).toBeDisabled()
    click('Cancelar')
    expect(send).not.toHaveBeenCalled()
    click('Salir de la familia')
    click('Confirmar salida')
    await closed()
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'leave', confirm: true })
    expect(logout).not.toHaveBeenCalled()
    click('Eliminar mi cuenta')
    fireEvent.click(screen.getByRole('checkbox', { name: /perderé mi historial/ }))
    click('Eliminar definitivamente')
    await closed()
    expect(send).toHaveBeenLastCalledWith({ type: 'delete', confirm: true })
    expect(logout).toHaveBeenCalledOnce()
  })

  it('mantiene la sesión si el borrado falla y no muestra el detalle privado del transporte', async () => {
    const { send, logout } = mount(member)
    send.mockRejectedValueOnce(new Error('detalle-privado-de-prueba'))
    click('Eliminar mi cuenta')
    fireEvent.click(screen.getByRole('checkbox', { name: /perderé mi historial/ }))
    click('Eliminar definitivamente')
    const message = await within(screen.getByRole('dialog')).findByRole('alert')
    expect(message).toHaveTextContent('No se pudo completar')
    expect(document.body.innerHTML).not.toContain('detalle-privado-de-prueba')
    expect(logout).not.toHaveBeenCalled()
    click('Cancelar')
    await closed()
    expect(button('Descargar mi historial')).toBeEnabled()
  })
})
