// The viewer: the pages of one document as images, stacked and centred, with the cited lines
// outlined, and the stored fields beside them. Pages load as they come into view. The address is
// the state: /doc/:id?page=2&lines=3,4 (the page from 1, the lines as the API counts them).
import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'

import type { DocumentOut } from '../api/types.ts'
import { Icon } from '../app/icons.tsx'
import { navigate } from '../app/location.ts'
import { Region } from '../app/Region.tsx'
import { hrefFor } from '../app/route.ts'
import { go } from '../home/go.ts'
import { fieldLabel } from '../common/fieldLabels.ts'
import { CARD_NOTE, isCard, isMasked, typeLabel, isRecording } from '../common/labels.ts'
import { formatField } from '../common/format.ts'
import { Locked } from '../common/Locked.tsx'
import { Masked } from '../common/Masked.tsx'
import { Recording } from '../common/Recording.tsx'
import { useMedia } from '../common/useMedia.ts'
import { usePageTitle } from '../common/usePageTitle.ts'
import { useInView } from '../common/useInView.ts'
import { useLines } from '../common/useLines.ts'
import { revealLabel, useReveal } from '../common/useReveal.ts'
import { VisitLink } from '../visits/VisitLink.tsx'
import { ChangePaper } from './ChangePaper.tsx'
import { NotesEditor } from './NotesEditor.tsx'
import { Outlines } from './Outlines.tsx'
import { RemovePaper } from './RemovePaper.tsx'
import { RevealSheet } from './RevealSheet.tsx'
import { ZoomLayer, type ZoomHandle } from './ZoomLayer.tsx'
import { parseLines } from './lines.ts'
import { useDocument } from './useDocument.ts'
import { REVEAL_TEXT } from './useSecretReveal.ts'

type Size = 'fit' | 'actual'
const SCALE_EPSILON = 0.001

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

// Smooth unless the person asked for less motion.
function bringIntoView(element: Element | null | undefined): void {
  const reduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  element?.scrollIntoView?.({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  )
}

function Page({
  id,
  index,
  total,
  size,
  current,
  outlined,
  chosen,
  onOutline,
  onZoomRef,
  onScale,
}: {
  id: string
  index: number
  total: number
  size: Size
  current: boolean
  outlined: number[]
  chosen: number
  onOutline: (idx: number) => void
  onZoomRef: (index: number, handle: ZoomHandle | null) => void
  onScale: (index: number, scale: number) => void
}) {
  const { ref, seen } = useInView<HTMLDivElement>()
  const [failed, setFailed] = useState(false)
  const load = seen || current
  const lines = useLines(load && outlined.length > 0 ? id : null, index)
  const boxes = lines.boxes.filter((line) => outlined.includes(line.idx))
  const zoomRef = useRef<ZoomHandle | null>(null)
  const setZoomRef = useCallback(
    (handle: ZoomHandle | null) => {
      zoomRef.current = handle
      onZoomRef(index, handle)
    },
    [index, onZoomRef],
  )
  // The boxes only exist once the lines have been read, so the scroll to the first one waits for
  // them (and for the image, which is already in its fixed-ratio frame).
  // Choosing another field moves the box on the same page, so the scroll follows the lines too,
  // and choosing the same field again brings its box back after the reader scrolled away.
  const which = boxes.map((line) => line.idx).join(',')
  const scrollKey = which === '' ? '' : `${which}#${chosen}`
  const prevChosen = useRef(chosen)
  useEffect(() => {
    if (!current || scrollKey === '') return
    if (chosen !== prevChosen.current) {
      prevChosen.current = chosen
      zoomRef.current?.snap()
    }
    bringIntoView(ref.current?.querySelector('.outline'))
  }, [current, scrollKey, chosen, ref])
  return (
    <div
      ref={ref}
      className="page-frame viewer-page"
      data-testid={`page-${index + 1}`}
      data-page={index + 1}
      data-size={size}
      data-current={current}
    >
      {!load ? null : failed ? (
        <p className="region-empty">This page cannot be shown.</p>
      ) : (
        <ZoomLayer ref={setZoomRef} min={1} max={4} onScaleChange={(to) => onScale(index, to)}>
          <img
            src={`/v1/documents/${encodeURIComponent(id)}/pages/${index}.png?width=${size === 'fit' ? 1200 : 1600}`}
            alt={`Page ${index + 1} of ${total}`}
            draggable={false}
            onError={() => setFailed(true)}
          />
          <Outlines
            outlines={boxes.map((line) => ({ idx: line.idx, bbox: line.bbox, text: line.text }))}
            onOpen={onOutline}
          />
        </ZoomLayer>
      )}
    </div>
  )
}

function LocateIcon() {
  return (
    <svg
      className="field-icon"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  )
}

function Fields({
  doc,
  chosen,
  onChoose,
}: {
  doc: DocumentOut
  chosen: string | undefined
  onChoose: (name: string, at: { page: number; lines: number[] }) => void
}) {
  const list = useRef<HTMLDListElement>(null)
  // The field you came to check is brought into view inside the inspector, moving it as little as
  // it can, so it never hides behind the fold of a short window.
  useEffect(() => {
    if (chosen === undefined) return
    list.current?.querySelector('.field-go[aria-pressed="true"]')?.scrollIntoView?.({
      block: 'nearest',
    })
  }, [chosen])
  const entries = Object.entries(doc.fields).filter(
    ([, value]) => value !== null && value !== '' && !(Array.isArray(value) && value.length === 0),
  )
  if (entries.length === 0) return <p className="hint">No fields were read from this file.</p>
  const located = entries.some(([name]) => doc.field_lines[name] !== undefined)
  return (
    <>
      {located && (
        <p className="hint fields-hint">
          A value with the pin <LocateIcon /> shows its line on the page.
        </p>
      )}
      <dl className="fields" ref={list}>
        {entries.map(([name, value]) => {
          const at = doc.field_lines[name]
          const masked = isMasked(doc.doc_type, name)
          const shown = formatField(doc.field_kinds[name], value)
          const pressed = name === chosen
          const button = (words: string, content: ReactNode) =>
            at === undefined ? (
              content
            ) : (
              <button
                type="button"
                className="field-go"
                aria-pressed={pressed}
                aria-label={`${words}, show on page`}
                onClick={() => onChoose(name, at)}
              >
                {content}
                <LocateIcon />
              </button>
            )
          return (
            <div key={name} className="field" aria-current={pressed ? 'true' : undefined}>
              <dt>{fieldLabel(name)}</dt>
              <dd className={doc.field_kinds[name] === 'identifier' ? 'identifier' : undefined}>
                {masked ? (
                  <>
                    <Masked
                      value={formatField(undefined, value)}
                      label={fieldLabel(name).toLowerCase()}
                    />
                    {at !== undefined && button(fieldLabel(name), <span>On page</span>)}
                  </>
                ) : (
                  button(`${fieldLabel(name)}: ${shown}`, shown)
                )}
              </dd>
            </div>
          )
        })}
      </dl>
    </>
  )
}

const HOME = hrefFor({ name: 'home' })
const ACTIVITY = hrefFor({ name: 'inbox', at: 'activity' })

export function PageViewer({
  id,
  page,
  lines,
  field,
  onChanged,
}: {
  id: string
  page: number
  lines: string | null
  field?: string
  onChanged?: () => void // a paper was removed: the counts around this screen follow
}) {
  const { loaded, reload } = useDocument(id)
  // What a change of kind or person did, by paper: it is said until another paper is opened.
  const [moved, setMoved] = useState<{ id: string; words: string } | null>(null)
  // What removing it said, by paper: the paper is gone, so this stands where it was.
  const [removed, setRemoved] = useState<{ id: string; words: string } | null>(null)
  const { state: revealed, reveal } = useReveal()
  const [size, setSize] = useState<Size>('fit')
  const [scales, setScales] = useState<Record<number, number>>({})
  const setScale = useCallback(
    (index: number, to: number) => setScales((have) => ({ ...have, [index]: to })),
    [],
  )
  const [chosen, setChosen] = useState(0)
  const [revealDocId, setRevealDocId] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const revealTrigger = useRef<HTMLButtonElement>(null)
  // The width viewer.css moves the panel under the pages at.
  const stacked = useMedia('(max-width: 60rem)')
  const zoomRefs = useRef(new Map<number, ZoomHandle>())
  const bindZoom = useCallback((index: number, handle: ZoomHandle | null) => {
    if (handle === null) zoomRefs.current.delete(index)
    else zoomRefs.current.set(index, handle)
  }, [])
  const total = loaded.state === 'full' ? Math.max(loaded.doc.page_count, 1) : 1
  // A recording has no pages: a player stands where they would.
  const sound = loaded.state === 'full' && isRecording(loaded.doc.doc_type)
  const current = Math.min(Math.max(page, 1), total)
  // The page being read: the one the address names, then whichever is in the middle of the screen
  // as the reader scrolls. The page number, the zoom buttons and the arrow keys go by it.
  const place = `${id}#${current}`
  const [was, setWas] = useState(place)
  const [seen, setSeen] = useState(current)
  if (was !== place) {
    setWas(place)
    setSeen(current)
  }
  const reading = Math.min(seen, total)
  const scale = scales[reading - 1] ?? 1
  useEffect(() => {
    if (total < 2 || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        const now = entries.find((entry) => entry.isIntersecting)?.target
        if (now instanceof HTMLElement) setSeen(Number(now.dataset.page))
      },
      { rootMargin: '-50% 0px -50% 0px' }, // a line across the middle of the screen
    )
    for (const frame of root.current?.querySelectorAll('.viewer-page') ?? [])
      observer.observe(frame)
    return () => observer.disconnect()
    // Another paper with as many pages has frames of its own.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [id, total])
  // `lines=` counts from 0 as the API does, while `page=` counts from 1.
  const outlined = parseLines(lines)

  const zoomKey = `${id}#${current}#${size}`
  const prevZoomKey = useRef(zoomKey)
  useEffect(() => {
    if (prevZoomKey.current === zoomKey) return
    prevZoomKey.current = zoomKey
    for (const handle of zoomRefs.current.values()) handle.snap()
    setScales({})
  }, [zoomKey])

  // On opening, and on a move to another page, the page (or the first cited line) comes into view.
  // A paper opened at its first page with nothing cited is already in view at the top of the
  // screen: centring that page would slide a phone screen down under its status bar.
  // The viewer stays mounted from one paper to the next, so "opening" is per paper.
  const openedFor = useRef<string | null>(null)
  useEffect(() => {
    if (loaded.state !== 'full') return
    const outline = root.current?.querySelector('.outline')
    const opening = openedFor.current !== id
    openedFor.current = id
    if (opening && outline == null && current === 1) return
    bringIntoView(outline ?? root.current?.querySelector(`[data-testid="page-${current}"]`))
  }, [loaded.state, current, id])

  useEffect(() => {
    function turn(next: number): void {
      const target = Math.min(Math.max(next, 1), total)
      if (target === reading) return
      if (target === current) {
        // Scrolled away from the page the address names: the address stays, the page comes back.
        setSeen(target)
        bringIntoView(root.current?.querySelector(`[data-testid="page-${target}"]`))
        return
      }
      navigate(hrefFor({ name: 'doc', id, page: target, lines: null }), { replace: true })
    }
    function onKey(event: KeyboardEvent): void {
      if (
        isTyping(event.target) ||
        document.querySelector('dialog[open]') !== null ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return
      }
      if (event.key === 'ArrowRight' || event.key === 'j') turn(reading + 1)
      else if (event.key === 'ArrowLeft' || event.key === 'k') turn(reading - 1)
      else if (event.key === 'Escape') {
        if (window.history.length > 1) window.history.back()
        else navigate(hrefFor({ name: 'search', q: '' }))
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [current, reading, total, id])

  const gone = removed?.id === id
  const title = gone
    ? 'Paper removed'
    : loaded.state === 'full'
      ? typeLabel(loaded.doc.doc_type)
      : 'Document'
  usePageTitle(title)
  const hasSecret =
    loaded.state === 'full' && loaded.doc.doc_type === 'card_front' && loaded.doc.has_secret
  const secretButton = hasSecret && (
    <button
      ref={revealTrigger}
      type="button"
      className="button card-secret-trigger"
      onClick={() => setRevealDocId(loaded.doc.id)}
    >
      {REVEAL_TEXT.trigger}
    </button>
  )
  if (gone)
    return (
      <>
        <h1 tabIndex={-1}>{title}</h1>
        <div className="removed-paper">
          <output>{removed.words}</output>
          <p className="actions">
            <a className="button button-primary" href={HOME} onClick={go(HOME)}>
              Go to Home
            </a>
            <a className="button" href={ACTIVITY} onClick={go(ACTIVITY)}>
              See it in Activity
            </a>
          </p>
        </div>
      </>
    )
  return (
    <>
      <h1 tabIndex={-1}>{title}</h1>
      <Region
        state={loaded.state}
        what="the document"
        error={loaded.state === 'error' ? loaded.error : undefined}
      >
        {loaded.state === 'full' && (
          <div className="viewer" ref={root}>
            {/* A card is mostly opened for its number. With the panel under the pages the button
                would be a screen further down, so it goes above them. */}
            {stacked && secretButton && <div className="viewer-first">{secretButton}</div>}
            <div className="viewer-pages">
              {sound ? (
                <Recording
                  src={`/v1/documents/${encodeURIComponent(id)}/file`}
                  label={typeLabel(loaded.doc.doc_type)}
                />
              ) : (
                Array.from({ length: total }, (_, index) => (
                  <Fragment key={`${id}:${index}`}>
                    <Page
                      id={id}
                      index={index}
                      total={total}
                      size={size}
                      current={index + 1 === current}
                      outlined={index + 1 === current ? outlined : []}
                      chosen={chosen}
                      onZoomRef={bindZoom}
                      onScale={setScale}
                      onOutline={(idx) =>
                        navigate(hrefFor({ name: 'doc', id, page: current, lines: String(idx) }), {
                          replace: true,
                        })
                      }
                    />
                    {/* The panel is far below the page being read, so each page says its own number.
                    The image's own words say it to a screen reader. */}
                    {stacked && total > 1 && (
                      <p className="hint viewer-page-number" aria-hidden="true">
                        Page {index + 1} of {total}
                      </p>
                    )}
                  </Fragment>
                ))
              )}
            </div>
            <aside className="inspector" aria-label="About this file">
              <h2 className="inspector-title">{typeLabel(loaded.doc.doc_type)}</h2>
              <p className="inspector-path">{loaded.doc.rel_path}</p>
              {isCard(loaded.doc.doc_type) && <p className="hint">{CARD_NOTE}</p>}
              {!sound && (
                <>
                  <p className="hint">
                    {stacked
                      ? `${total} ${total === 1 ? 'page' : 'pages'}`
                      : `Page ${reading} of ${total}`}
                  </p>
                  <div className="size-control" role="radiogroup" aria-label="Page size">
                    {(
                      [
                        ['fit', 'Fit width'],
                        ['actual', '100%'],
                      ] as const
                    ).map(([value, text]) => (
                      <label key={value} className="size-option">
                        <input
                          type="radio"
                          name="size"
                          checked={size === value}
                          onChange={() => setSize(value)}
                        />
                        <span>{text}</span>
                      </label>
                    ))}
                  </div>
                  {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
                  <div className="zoom-controls" role="group" aria-label="Zoom">
                    <button
                      type="button"
                      className="button zoom-button"
                      aria-label="Zoom out"
                      disabled={scale <= 1 + SCALE_EPSILON}
                      onClick={() => zoomRefs.current.get(reading - 1)?.zoomOut()}
                    >
                      <Icon name="zoomOut" />
                    </button>
                    <button
                      type="button"
                      className="button zoom-button"
                      aria-label="Reset zoom"
                      disabled={scale <= 1 + SCALE_EPSILON}
                      onClick={() => zoomRefs.current.get(reading - 1)?.reset()}
                    >
                      <Icon name="zoomReset" />
                    </button>
                    <button
                      type="button"
                      className="button zoom-button"
                      aria-label="Zoom in"
                      disabled={scale >= 4 - SCALE_EPSILON}
                      onClick={() => zoomRefs.current.get(reading - 1)?.zoomIn()}
                    >
                      <Icon name="zoomIn" />
                    </button>
                  </div>
                </>
              )}
              {sound && <VisitLink key={id} id={loaded.doc.id} />}
              <div className="actions">
                <button
                  type="button"
                  className="button"
                  onClick={() => reveal(loaded.doc.id, loaded.doc.drive_path)}
                >
                  {revealLabel()}
                </button>
                {!stacked && secretButton}
                {!isCard(loaded.doc.doc_type) && (
                  <a
                    className="button"
                    href={`/v1/documents/${encodeURIComponent(loaded.doc.id)}/file`}
                    download={basename(loaded.doc.rel_path)}
                  >
                    Download original
                  </a>
                )}
                {loaded.doc.locked == null && (
                  <>
                    <ChangePaper
                      key={loaded.doc.id}
                      doc={loaded.doc}
                      onMoved={(words) => {
                        setMoved({ id: loaded.doc.id, words })
                        reload()
                      }}
                    />
                    <RemovePaper
                      id={loaded.doc.id}
                      card={isCard(loaded.doc.doc_type)}
                      onRemoved={(words) => {
                        setRemoved({ id: loaded.doc.id, words })
                        onChanged?.()
                      }}
                    />
                  </>
                )}
              </div>
              {loaded.doc.locked != null && <Locked why={loaded.doc.locked} />}
              {moved?.id === loaded.doc.id && moved.words !== '' && (
                <output className="reveal-note">{moved.words}</output>
              )}
              {revealed.kind === 'ok' && <output className="reveal-note">{revealed.text}</output>}
              {revealed.kind === 'error' && (
                <p className="region-error" role="alert">
                  {revealed.text}
                </p>
              )}
              <Fields
                doc={loaded.doc}
                chosen={field}
                onChoose={(name, at) => {
                  for (const handle of zoomRefs.current.values()) handle.snap()
                  setScales({})
                  setChosen((count) => count + 1)
                  navigate(
                    hrefFor({
                      name: 'doc',
                      id,
                      page: at.page,
                      lines: at.lines.join(','),
                      field: name,
                    }),
                    { replace: true },
                  )
                }}
              />
              {/* a recording has no paper to put away and no login */}
              {!sound && (
                <NotesEditor documentId={loaded.doc.id} readOnly={loaded.doc.locked != null} />
              )}
            </aside>
            {hasSecret && (
              <RevealSheet
                key={loaded.doc.id}
                documentId={loaded.doc.id}
                open={revealDocId === loaded.doc.id}
                onClose={() => setRevealDocId(null)}
                opener={() => revealTrigger.current}
              />
            )}
          </div>
        )}
      </Region>
    </>
  )
}
