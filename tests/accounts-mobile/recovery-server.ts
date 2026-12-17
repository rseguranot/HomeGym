// Reloj determinista exclusivo del proceso de pruebas de recuperación.
const now = Date.parse('2026-12-15T06:00:00-04:00')
Date.now = () => now
void import('../../server/lab')
