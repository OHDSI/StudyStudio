import * as React from 'react'
import { useStudyStore } from '@/store/useStudyStore'
import { idleExpired } from '@/lib/security/session'

const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

/** Lock every unlocked signing key after the session's idle period without keyboard or pointer input (R1.7). */
export function useIdleLock() {
  const unlocked = useStudyStore((s) => s.signers.length > 0)
  const minutes = useStudyStore((s) => s.session.idleLockMinutes)
  const lockIdle = useStudyStore((s) => s.lockIdle)
  React.useEffect(() => {
    if (!unlocked) return
    let last = Date.now()
    const touch = () => {
      last = Date.now()
    }
    for (const e of ACTIVITY) window.addEventListener(e, touch, { passive: true, capture: true })
    const timer = window.setInterval(() => {
      if (idleExpired(last, Date.now(), minutes)) lockIdle()
    }, 15_000)
    return () => {
      for (const e of ACTIVITY) window.removeEventListener(e, touch, { capture: true })
      window.clearInterval(timer)
    }
  }, [unlocked, minutes, lockIdle])
}
