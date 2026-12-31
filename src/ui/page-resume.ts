/** Las vistas abiertas vuelven a consultar cuando la página recupera atención o red. */
export function onPageResume(refresh: (event: Event) => void, offline?: () => void) {
  window.addEventListener('focus', refresh)
  window.addEventListener('online', refresh)
  if (offline) window.addEventListener('offline', offline)
  window.addEventListener('pageshow', refresh)
  document.addEventListener('visibilitychange', refresh)
  return () => {
    window.removeEventListener('focus', refresh)
    window.removeEventListener('online', refresh)
    if (offline) window.removeEventListener('offline', offline)
    window.removeEventListener('pageshow', refresh)
    document.removeEventListener('visibilitychange', refresh)
  }
}
