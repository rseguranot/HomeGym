import { useCallback, useEffect, useRef, useState } from 'react'
import { demoMemory } from '../coach/demo-memory'
import { preferBrief } from '../coach/style'
import type { CoachResult } from '../contracts/coach'
import type { MemoryEdit } from './MemoryPanel'

type State = { profileId: string; memory?: CoachResult['memory']; issue?: string }
const unavailable = 'No pude abrir tus notas en este dispositivo. Puedes seguir consultando tu plan.'

export function useDemoMemory(profileId: string) {
  const [state, set] = useState<State>()
  const [busy, lock] = useState(false)
  const generation = useRef(0)
  const writing = useRef(false)
  const read = useCallback(async () => {
    if (writing.current) return
    const id = ++generation.current
    try {
      const memory = await demoMemory(profileId, { type: 'status' })
      if (generation.current === id) set({ profileId, memory })
    } catch {
      if (generation.current === id) set({ profileId, issue: unavailable })
    }
  }, [profileId])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function refresh() {
      clearTimeout(timer)
      const now = new Date()
      const tomorrow = new Date(now)
      tomorrow.setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, tomorrow.getTime() - now.getTime() + 50)
      void read()
    }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      generation.current++
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [read])

  async function save(command: MemoryEdit) {
    if (writing.current) return false
    writing.current = true
    lock(true)
    const id = ++generation.current
    try {
      const memory = await demoMemory(profileId, command)
      if (generation.current !== id) return false
      set({ profileId, memory })
      return true
    } catch {
      if (generation.current !== id) return false
      try {
        const memory = await demoMemory(profileId, { type: 'status' })
        if (generation.current === id) set({ profileId, memory, issue: memory.revision !== command.revision
          ? 'Las notas cambiaron. Revisa la lista actualizada antes de continuar.'
          : 'No pude guardar el cambio. Revisa la nota y el espacio disponible.' })
      } catch {
        if (generation.current === id) set({ profileId, issue: unavailable })
      }
      return false
    } finally {
      writing.current = false
      if (generation.current === id) lock(false)
    }
  }

  const current = state?.profileId === profileId ? state : undefined
  const memory = current?.memory
  const brief = !!memory && preferBrief(memory.entries.map(item => item.text).reverse().join('\n'))
  return { memory, brief, busy, save, issue: current?.issue }
}
