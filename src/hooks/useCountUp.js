import { useState, useEffect, useRef } from 'react'

/**
 * Smoothly animates a numeric value on initial mount.
 * Respects `prefers-reduced-motion` and avoids continuous animations on subsequent updates.
 */
export function useCountUp(targetValue, duration = 450) {
  const numericTarget = Number(targetValue) || 0
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  const [animState, setAnimState] = useState(() => ({
    done: prefersReducedMotion || numericTarget === 0,
    value: prefersReducedMotion ? numericTarget : 0
  }))
  const startedRef = useRef(false)

  useEffect(() => {
    if (startedRef.current || prefersReducedMotion || numericTarget === 0) {
      return
    }
    startedRef.current = true

    let rafId = null
    const startTime = performance.now()

    const tick = (now) => {
      const elapsed = now - startTime
      const progress = Math.min(elapsed / duration, 1)
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - progress, 3)
      const nextValue = Math.round(numericTarget * eased)
      const done = progress >= 1
      setAnimState({ done, value: nextValue })
      if (!done) {
        rafId = requestAnimationFrame(tick)
      }
    }

    rafId = requestAnimationFrame(tick)
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [numericTarget, duration, prefersReducedMotion])

  return animState.done ? numericTarget : animState.value
}
