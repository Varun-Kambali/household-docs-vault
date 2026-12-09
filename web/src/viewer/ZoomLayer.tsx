// Pinch, pan and double-tap zoom for one page in the viewer. Wraps the page image and its
// cited-line outlines so they scale together, while keeping touch-action set only on the layer
// (pan-y at rest so one-finger scroll still works, none above scale 1 so one-finger pan works).
import Panzoom, { type PanzoomObject } from '@panzoom/panzoom/dist/panzoom.es.js'
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react'

const DOUBLE_TAP_MS = 300
const DOUBLE_TAP_PX = 24
const TAP_SLOP_PX = 8

export type ZoomHandle = {
  zoomIn: () => void
  zoomOut: () => void
  reset: () => void
}

function reducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export function ZoomLayer({
  ref,
  min = 1,
  max = 4,
  onScaleChange,
  children,
}: {
  ref?: Ref<ZoomHandle>
  min?: number
  max?: number
  onScaleChange?: ((scale: number) => void) | undefined
  children: ReactNode
}) {
  const innerRef = useRef<HTMLDivElement>(null)
  const panzoomRef = useRef<PanzoomObject | null>(null)
  const onScaleChangeRef = useRef(onScaleChange)
  useEffect(() => {
    onScaleChangeRef.current = onScaleChange
  })

  const syncScale = useCallback(
    (instance: PanzoomObject) => {
      const next = instance.getScale()
      const touchAction = next > min ? 'none' : 'pan-y'
      if (instance.getOptions().touchAction !== touchAction) {
        instance.setOptions({ touchAction })
      }
      onScaleChangeRef.current?.(next)
    },
    [min],
  )

  useEffect(() => {
    const elem = innerRef.current
    if (elem === null) return

    const instance = Panzoom(elem, {
      minScale: min,
      maxScale: max,
      contain: 'outside',
      cursor: 'default',
      touchAction: 'pan-y',
      animate: !reducedMotion(),
    })
    panzoomRef.current = instance

    let dragStart: { id: number; x: number; y: number } | null = null
    let tapDown: { id: number; x: number; y: number } | null = null
    let lastTap: { x: number; y: number; time: number } | null = null
    let dragged = false
    let cancelClick = false
    const activePointers = new Set<number>()

    const onChange = (): void => {
      syncScale(instance)
    }

    const onPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0) return
      activePointers.add(event.pointerId)
      dragged = false
      cancelClick = false

      if (activePointers.size > 1) {
        dragStart = null
        tapDown = null
        lastTap = null
        return
      }
      dragStart = { id: event.pointerId, x: event.clientX, y: event.clientY }
      if ((event.target as Element | null)?.closest?.('.outline')) {
        tapDown = null
        lastTap = null
        return
      }
      tapDown = { id: event.pointerId, x: event.clientX, y: event.clientY }
    }

    const onPointerMove = (event: PointerEvent): void => {
      if (dragStart !== null && event.pointerId === dragStart.id) {
        if (Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) > TAP_SLOP_PX) {
          dragged = true
          tapDown = null
        }
      }
    }

    const onPointerUp = (event: PointerEvent): void => {
      activePointers.delete(event.pointerId)
      if (dragStart !== null && event.pointerId === dragStart.id) dragStart = null
      if (dragged) {
        cancelClick = true
        setTimeout(() => {
          cancelClick = false
        }, 0)
        dragged = false
      }
      if (tapDown === null || event.pointerId !== tapDown.id) return

      const moved = Math.hypot(event.clientX - tapDown.x, event.clientY - tapDown.y)
      tapDown = null
      if (moved > TAP_SLOP_PX) return

      const now = Date.now()
      const x = event.clientX
      const y = event.clientY
      if (
        lastTap !== null &&
        now - lastTap.time <= DOUBLE_TAP_MS &&
        Math.hypot(x - lastTap.x, y - lastTap.y) <= DOUBLE_TAP_PX
      ) {
        lastTap = null
        const animate = !reducedMotion()
        if (instance.getScale() > min) {
          instance.reset({ animate })
        } else {
          const targetScale = Math.min(2, max)
          const rect = elem.getBoundingClientRect()
          if (rect.width > 0 && rect.height > 0) {
            instance.zoomToPoint(targetScale, { clientX: x, clientY: y }, { animate })
          } else {
            instance.zoom(targetScale, { animate })
          }
        }
        syncScale(instance)
      } else {
        lastTap = { x, y, time: now }
      }
    }

    const onPointerCancel = (event: PointerEvent): void => {
      activePointers.delete(event.pointerId)
      if (dragStart?.id === event.pointerId) dragStart = null
      if (tapDown?.id === event.pointerId) tapDown = null
      dragged = false
    }

    const onClickCapture = (event: MouseEvent): void => {
      if (!cancelClick) return
      cancelClick = false
      event.preventDefault()
      event.stopPropagation()
    }

    elem.addEventListener('panzoomchange', onChange)
    // Capture on the inner element so Panzoom's handleStartEvent stopPropagation does not hide taps.
    elem.addEventListener('pointerdown', onPointerDown, true)
    elem.addEventListener('click', onClickCapture, true)
    document.addEventListener('pointermove', onPointerMove)
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('pointercancel', onPointerCancel)

    return () => {
      elem.removeEventListener('panzoomchange', onChange)
      elem.removeEventListener('pointerdown', onPointerDown, true)
      elem.removeEventListener('click', onClickCapture, true)
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('pointerup', onPointerUp)
      document.removeEventListener('pointercancel', onPointerCancel)
      instance.destroy()
      panzoomRef.current = null
    }
  }, [min, max, syncScale])

  useImperativeHandle(ref, () => {
    const run = (act: (instance: PanzoomObject, opts: { animate: boolean }) => void): void => {
      const instance = panzoomRef.current
      if (instance === null) return
      act(instance, { animate: !reducedMotion() })
      syncScale(instance)
    }
    return {
      zoomIn: () => run((instance, opts) => instance.zoomIn(opts)),
      zoomOut: () => run((instance, opts) => instance.zoomOut(opts)),
      reset: () => run((instance, opts) => instance.reset(opts)),
    }
  }, [syncScale])

  return (
    <div className="zoom-layer">
      <div className="zoom-content" ref={innerRef}>
        {children}
      </div>
    </div>
  )
}
