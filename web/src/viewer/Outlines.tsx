// The cited lines, drawn on the page image. A box is the line's position on the page, as a share
// of its width and height. Each one has a 2 px border with an offset as well as a tint, so it is
// not told apart by colour alone. A box is a button named by its line: in a result it opens the
// viewer at that line, and in the viewer it moves the mark to that line.
import { type CSSProperties, Fragment } from 'react'

export type Outline = {
  idx: number
  bbox: readonly [number, number, number, number]
  text?: string | undefined
}

function name(outline: Outline): string {
  const text = outline.text?.trim() ?? ''
  const short = text.length > 40 ? `${text.slice(0, 40)}...` : text
  return short === '' ? `Line ${outline.idx + 1}` : `Line ${outline.idx + 1}: ${short}`
}

// The line's box as custom properties, so the stylesheet decides how it is drawn: exactly where the
// line is, or (under a touch screen) as a 44 px target centred on that spot with the exact box
// drawn by a separate mark.
type Place = CSSProperties & Record<`--${string}`, string>

function place(bbox: Outline['bbox']): Place {
  const [x0, y0, x1, y1] = bbox
  return {
    '--x': `${x0 * 100}%`,
    '--y': `${y0 * 100}%`,
    '--w': `${(x1 - x0) * 100}%`,
    '--h': `${(y1 - y0) * 100}%`,
    '--cx': `${((x0 + x1) / 2) * 100}%`,
    '--cy': `${((y0 + y1) / 2) * 100}%`,
  }
}

export function Outlines({
  outlines,
  onOpen,
}: {
  outlines: Outline[]
  onOpen: (idx: number) => void
}) {
  return (
    <>
      {outlines.map((outline) => (
        <Fragment key={outline.idx}>
          <span className="outline-mark" aria-hidden="true" style={place(outline.bbox)} />
          <button
            type="button"
            className="outline"
            aria-label={name(outline)}
            style={place(outline.bbox)}
            data-line={outline.idx}
            onClick={() => onOpen(outline.idx)}
          />
        </Fragment>
      ))}
    </>
  )
}
