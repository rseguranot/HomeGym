// El simulador y la aplicación comparten el origen, pero tienen documentos distintos.
const marker = 'data-homegym-training'
export function trainingBusy(doc: Document = document) {
  return doc.documentElement?.hasAttribute(marker) === true
}

let holds = 0
export function holdUpdates() {
  if (++holds === 1) document.documentElement.setAttribute(marker, '')
  let released = false
  return () => {
    if (released) return
    released = true
    if (--holds === 0) document.documentElement.removeAttribute(marker)
  }
}

export function observeTraining(notify: () => void, doc: Document = document) {
  const root = doc.documentElement
  if (!root) return () => {}
  const observer = new MutationObserver(notify)
  observer.observe(root, { attributes: true, attributeFilter: [marker] })
  return () => observer.disconnect()
}
