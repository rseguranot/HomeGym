import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Coach } from '../contracts'
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const modal = ref.current!
    const trigger = document.activeElement
    modal.showModal()
    modal.querySelector('button')?.focus({ preventScroll: true })
    return () => {
      modal.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <article>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="Cerrar" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </article>
    </dialog>
  )
}
export function Brand() {
  return (
    <div className="brand" aria-label="HomeGym">
      <img alt="" src="/hg.svg" />
      <span>
        <em>Home</em>Gym
      </span>
    </div>
  )
}
export function Portrait({ coach }: { coach: Coach }) {
  return (
    <>
      <div className="slashes" />
      <img
        className="portrait"
        src={'/media/' + (coach === 'Leo' ? 'leo' : 'sofia') + '-hg.webp'}
        alt=""
        onError={(e) => {
          e.currentTarget.hidden = true
        }}
      />
    </>
  )
}
export function iso(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export function local(date: string) {
  return new Date(date + 'T12:00:00')
}
export const label = (date: string) =>
  local(date).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'short' })
