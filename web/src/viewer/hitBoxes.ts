// The tap target of each cited line on a touch screen (Ruling R49). A line can be a few pixels
// tall, so its target grows to `min` each way around its centre. Two cited lines close together
// would then overlap and a later one would cover an earlier one, so a target grows only as far as
// the midpoint between its centre and the centre of the nearest cited line above or below that it
// overlaps sideways. Every tap then goes to the line whose centre is nearest in y. A target
// squeezed under `min` by a neighbour is the WCAG 2.5.8 spacing case: its neighbours' targets
// are what keep it from being mis-tapped. Computed once per page from the boxes, never from a tap.
export type Bbox = readonly [number, number, number, number]
export type Size = { width: number; height: number }
export type Hit = { left: number; top: number; width: number; height: number }

export function hitBoxes(boxes: readonly Bbox[], size: Size, min: number): Hit[] {
  const grown = boxes.map(([x0, y0, x1, y1]) => {
    const cx = ((x0 + x1) / 2) * size.width
    const cy = ((y0 + y1) / 2) * size.height
    const width = Math.max((x1 - x0) * size.width, min)
    const height = Math.max((y1 - y0) * size.height, min)
    return {
      cx,
      cy,
      left: cx - width / 2,
      right: cx + width / 2,
      top: cy - height / 2,
      bottom: cy + height / 2,
    }
  })
  return grown.map((box, i) => {
    let { top, bottom } = box
    grown.forEach((other, j) => {
      if (j === i || other.cy === box.cy) return
      if (other.left >= box.right || other.right <= box.left) return
      const mid = (other.cy + box.cy) / 2
      if (other.cy < box.cy) top = Math.max(top, mid)
      else bottom = Math.min(bottom, mid)
    })
    return { left: box.left, top, width: box.right - box.left, height: bottom - top }
  })
}
