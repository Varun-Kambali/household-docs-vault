// Drag a card sideways. A drag longer than the threshold acts; a shorter one springs back. The
// card is moved by two custom properties (`--dx`, `--turn`) that its stylesheet reads, and three
// attributes say what the drag is doing: `data-drag` while the pointer is down, `data-swipe` with
// the side once it has moved far enough to show what is underneath, and `data-armed` once letting
// go would act. A side with no handler does not move. Buttons and links on the card keep their
// own clicks; touch scrolls the page up and down (the card says `touch-action: pan-y`).
import { type RefObject, useEffect, useRef } from 'react'

export const SWIPE_THRESHOLD = 110
const REVEAL = 16 // the drag that shows what the swipe would do
const SLOP = 6 // the drag that counts as a drag and not a click
const TURN_PER_PX = 1 / 60 // a degree of tilt for every 60 px

type Options = {
  threshold?: number
  onLeft?: () => void
  onRight?: () => void
  enabled?: boolean
}

export function useSwipe(ref: RefObject<HTMLElement | null>, options: Options): void {
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })

  useEffect(() => {
    const card = ref.current
    if (card === null) return
    let from: { id: number; x: number } | null = null
    let dx = 0

    function reset(): void {
      from = null
      dx = 0
      card?.style.removeProperty('--dx')
      card?.style.removeProperty('--turn')
      for (const name of ['drag', 'swipe', 'armed']) delete card?.dataset[name]
    }

    function down(event: PointerEvent): void {
      const target = event.target instanceof Element ? event.target : null
      if (latest.current.enabled === false || event.button !== 0 || target?.closest('a, button'))
        return
      from = { id: event.pointerId, x: event.clientX }
      dx = 0
    }

    function move(event: PointerEvent): void {
      if (from === null || event.pointerId !== from.id || card === null) return
      const { onLeft, onRight, threshold = SWIPE_THRESHOLD } = latest.current
      let moved = event.clientX - from.x
      if ((moved > 0 && !onRight) || (moved < 0 && !onLeft)) moved = 0
      if (card.dataset.drag === undefined) {
        if (Math.abs(moved) < SLOP) return
        card.dataset.drag = ''
        // Keep the pointer on the card even when it leaves it.
        card.setPointerCapture?.(event.pointerId)
      }
      dx = moved
      card.style.setProperty('--dx', `${dx}px`)
      card.style.setProperty('--turn', `${dx * TURN_PER_PX}deg`)
      if (Math.abs(dx) > REVEAL) card.dataset.swipe = dx > 0 ? 'right' : 'left'
      else delete card.dataset.swipe
      if (Math.abs(dx) > threshold) card.dataset.armed = ''
      else delete card.dataset.armed
    }

    function up(event: PointerEvent): void {
      if (from === null || event.pointerId !== from.id) return
      const { onLeft, onRight, threshold = SWIPE_THRESHOLD } = latest.current
      const far = dx
      reset()
      if (far > threshold) onRight?.()
      else if (far < -threshold) onLeft?.()
    }

    card.addEventListener('pointerdown', down)
    card.addEventListener('pointermove', move)
    card.addEventListener('pointerup', up)
    card.addEventListener('pointercancel', reset)
    return () => {
      card.removeEventListener('pointerdown', down)
      card.removeEventListener('pointermove', move)
      card.removeEventListener('pointerup', up)
      card.removeEventListener('pointercancel', reset)
    }
    // The card is mounted for the life of its ticket.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [ref])
}
