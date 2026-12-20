// One highlight that glides to the row under the pointer or the keyboard. The rows carry
// `data-glide`; the highlight is a single element that moves with a transform, so the motion
// costs no layout. It hides over the current row, which has the chip, and when the
// pointer or focus leaves the list.
import { useEffect, useRef } from 'react'

export function useGlide() {
  const listRef = useRef<HTMLDivElement>(null)
  const glideRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = listRef.current
    const glide = glideRef.current
    if (list === null || glide === null) return
    function moveTo(target: EventTarget | null): void {
      const row = target instanceof Element ? target.closest<HTMLElement>('[data-glide]') : null
      if (row === null || list === null || glide === null) return
      const at = row.getBoundingClientRect()
      const from = list.getBoundingClientRect()
      glide.style.transform = `translate(${at.left - from.left}px, ${at.top - from.top}px)`
      glide.style.width = `${at.width}px`
      glide.style.height = `${at.height}px`
      glide.style.opacity = row.dataset.current === 'true' ? '0' : '1'
    }
    const hide = () => {
      if (glide !== null) glide.style.opacity = '0'
    }
    // A finger has no hover: iOS sends no pointerleave after a touch that scrolled, so a
    // highlight it brought would stay on the row under the finger.
    const over = (event: Event) => {
      if ((event as PointerEvent).pointerType === 'touch') return
      moveTo(event.target)
    }
    const out = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !list.contains(event.relatedTarget)) hide()
    }
    list.addEventListener('pointerover', over)
    list.addEventListener('focusin', over)
    list.addEventListener('pointerleave', hide)
    list.addEventListener('focusout', out)
    return () => {
      list.removeEventListener('pointerover', over)
      list.removeEventListener('focusin', over)
      list.removeEventListener('pointerleave', hide)
      list.removeEventListener('focusout', out)
    }
  }, [])
  return { listRef, glideRef }
}
