// One chip marks the current sidebar row. It is a single element moved with a transform (like
// the glide), so sliding it costs no layout. It is placed without a slide the first time and
// slides after that; it is measured after every render and again when the list changes size.
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react'

export function useCurrentChip(listRef: RefObject<HTMLElement | null>) {
  const chipRef = useRef<HTMLDivElement>(null)
  const frame = useRef<number | null>(null)

  const place = useCallback((): void => {
    const list = listRef.current
    const chip = chipRef.current
    if (list === null || chip === null) return
    const row = list.querySelector<HTMLElement>("[data-current='true']")
    if (row === null) {
      chip.dataset.shown = 'false'
      return
    }
    const at = row.getBoundingClientRect()
    const from = list.getBoundingClientRect()
    chip.style.transform = `translate(${at.left - from.left}px, ${at.top - from.top}px)`
    chip.style.width = `${at.width}px`
    chip.style.height = `${at.height}px`
    chip.dataset.shown = 'true'
    // One frame after the first placement the slide switches on, so that one does not animate.
    if (frame.current === null && chip.dataset.ready === undefined) {
      frame.current = requestAnimationFrame(() => {
        chip.dataset.ready = 'true'
      })
    }
  }, [listRef])

  // After every render: the current row may have changed.
  useLayoutEffect(place)

  useEffect(() => {
    const list = listRef.current
    const watcher =
      list !== null && typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    if (list !== null) watcher?.observe(list)
    // A branch row slides in from 4 px left; place the chip again once that has finished.
    list?.addEventListener('animationend', place)
    return () => {
      list?.removeEventListener('animationend', place)
      watcher?.disconnect()
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
    }
  }, [listRef, place])

  return chipRef
}
