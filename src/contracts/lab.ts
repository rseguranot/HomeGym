// Cuentas de prueba para el servidor local efímero.
export const labProfiles = [
  'Alex',
  'Ana',
  'Juan',
  'Mar',
  'Luis',
  'Eva',
  'Diego',
  'Julia',
  'Pablo',
  'Sol',
].map((name) => ({
  name,
  sub: 'lab-' + name.toLowerCase(),
  email: name.toLowerCase() + '@example.test',
}))
