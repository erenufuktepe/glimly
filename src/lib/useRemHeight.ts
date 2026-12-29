import { useCallback, useState } from 'react'

/**
 * The height of the element `ref` goes on, in rem: measured as it mounts (before it is painted) and again whenever
 * it resizes. Infinity with no ResizeObserver.
 */
export function useRemHeight<T extends HTMLElement>(): [ref: (element: T | null) => void, height: number] {
  const [height, setHeight] = useState(Infinity)

  const ref = useCallback((element: T | null) => {
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () =>
      setHeight(
        element.clientHeight / (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16),
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return [ref, height]
}
