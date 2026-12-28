// The printed row, cut out of the prescription's own page. The page's picture is fetched once,
// kept while the check screen is open (the Mac sends it as not to be stored) and let go after.
import { useContext, useEffect, useRef, useState } from 'react'

import { hrefFor } from '../app/route.ts'
import { go } from '../home/go.ts'
import { cut, PagesContext, type Place } from './pages.ts'
import { SAY } from './words.ts'

export function Strip({
  doc,
  place,
  words,
  onOpen,
}: {
  doc: string
  place: Place
  words: string
  onOpen: () => void
}) {
  const load = useContext(PagesContext)
  const url = `/v1/documents/${encodeURIComponent(doc)}/pages/${place.page - 1}.png?width=2000`
  const [image, setImage] = useState<{ url: string; src: string | null } | null>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [width, setWidth] = useState(0)
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let gone = false
    load?.(url)
      .then((src) => {
        if (!gone) setImage({ url, src })
      })
      .catch(() => {
        if (!gone) setImage({ url, src: null })
      })
    return () => {
      gone = true
    }
  }, [load, url])
  useEffect(() => {
    const el = frame.current
    if (el === null) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watcher = new ResizeObserver(measure)
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [])

  const here = image?.url === url ? image : null
  const href = hrefFor({ name: 'doc', id: doc, page: place.page, lines: null })
  const open = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onOpen()
    go(href)(event)
  }
  if (here !== null && here.src === null)
    return (
      <>
        <p>{words}</p>
        <a className="visit-link" href={href} onClick={open}>
          {SAY.openPrescription}
        </a>
      </>
    )
  const shown = size === null ? null : cut(place, size.width, size.height, width)
  return (
    <div className="visit-strip" ref={frame}>
      {/* The link reaches a thumb's height; the cut keeps the height of its own row. */}
      <a className="visit-reach" href={href} onClick={open}>
        <span className="visit-cut" style={shown === null ? undefined : shown.box}>
          {here?.src != null && (
            <img
              src={here.src}
              alt={words}
              draggable={false}
              onLoad={(event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget
                if (naturalWidth > 0) setSize({ width: naturalWidth, height: naturalHeight })
              }}
              style={
                shown === null
                  ? undefined
                  : {
                      width: shown.page.width,
                      transform: `translate(${shown.page.x}px, ${shown.page.y}px)`,
                    }
              }
            />
          )}
        </span>
      </a>
    </div>
  )
}
