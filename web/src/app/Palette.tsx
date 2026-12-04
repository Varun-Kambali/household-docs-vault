// The command palette: one box for jumping, finding and doing. It grows out of the toolbar's
// search box (a transform from the box's rectangle to its own, 280 ms), and reduced motion opens
// it in place. The pattern is a combobox over a listbox: the field keeps the keyboard, the arrow
// keys move a selection that the field points at, and Enter acts on it, or on the free text.
// The roles are the ARIA combobox pattern; a native dialog, select or option cannot hold rows made
// of faces, tiles and names.
/* oxlint-disable jsx-a11y/prefer-tag-over-role */
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { formatDate } from '../common/format.ts'
import { isCard, typeLabel } from '../common/labels.ts'
import { Face, Owners } from '../common/Person.tsx'
import { usePersonMarks } from '../common/personColour.ts'
import { keyParts } from '../search/rowText.ts'
import { Icon } from './icons.tsx'
import { navigate } from './location.ts'
import { Tile } from './sidebarParts.tsx'
import type { Counts } from './useCounts.ts'
import { type Item, usePalette } from './usePalette.ts'

const LEAVE_FALLBACK_MS = 180 // used only where the token cannot be read (a test without CSS)
const LEAVE_SLACK_MS = 10 // a little over the close, so the last frame is not cut

// The close takes --dur-palette-out; reading it keeps the stylesheet the one place it is set.
export function leaveMs(): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--dur-palette-out')
  const time = /^\s*([\d.]+)(ms|s)\s*$/.exec(value)
  const ms = time === null ? LEAVE_FALLBACK_MS : Number(time[1]) * (time[2] === 's' ? 1000 : 1)
  return ms + LEAVE_SLACK_MS
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

// Whether there is a box to grow from: it was measured, and it is on screen.
function grows(origin: DOMRect | null): origin is DOMRect {
  return origin !== null && origin.width > 0 && origin.height > 0 && !reducedMotion()
}

// The transform that makes the palette look like the box it grows from.
function fromBox(box: DOMRect, to: DOMRect): string {
  const x = box.left - to.left
  const y = box.top - to.top
  return `translate(${x}px, ${y}px) scale(${box.width / to.width}, ${box.height / to.height})`
}

export function Palette({
  open,
  onClose,
  origin,
  counts = null,
}: {
  open: boolean
  onClose: () => void
  // The search box's rectangle; null when it is not on screen, and the palette opens in place.
  origin: DOMRect | null
  counts?: Counts | null
}) {
  const [was, setWas] = useState(open)
  const [leaving, setLeaving] = useState(false)
  const [session, setSession] = useState(0)
  // Open and close are seen as the props change, so the closing palette can stay for its exit.
  if (open !== was) {
    setWas(open)
    if (open) {
      setLeaving(false)
      setSession((n) => n + 1)
    } else {
      setLeaving(grows(origin))
    }
  }
  if (!open && !leaving) return null
  return (
    <Panel
      key={session}
      onClose={onClose}
      origin={origin}
      counts={counts}
      leaving={!open}
      onGone={() => setLeaving(false)}
    />
  )
}

function Panel({
  onClose,
  origin,
  counts,
  leaving,
  onGone,
}: {
  onClose: () => void
  origin: DOMRect | null
  counts: Counts | null
  leaving: boolean
  onGone: () => void
}) {
  const marks = usePersonMarks()
  const [text, setText] = useState('')
  // The selected row, by id: rows come and go as documents arrive, and the choice stays on its row.
  const [pick, setPick] = useState<string | null>(null)
  const { jump, documents, doit, items } = usePalette(text, counts)
  const dialog = useRef<HTMLDivElement>(null)
  const startedFrom = useRef(origin)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const optionId = (item: Item): string => `${listId}-${item.id}`

  // Growing from the search box: start as the box, then let go. The two steps are a frame apart,
  // so the browser has drawn the first one.
  useLayoutEffect(() => {
    const el = dialog.current
    if (el === null || !grows(startedFrom.current)) return
    const to = el.getBoundingClientRect()
    if (to.width === 0 || to.height === 0) return
    el.style.transition = 'none'
    el.style.transform = fromBox(startedFrom.current, to)
    el.style.opacity = 'var(--opacity-grow)'
    const frame = requestAnimationFrame(() => {
      el.style.transition =
        'transform var(--dur-palette) var(--ease), opacity var(--dur-short) var(--ease)'
      el.style.transform = 'none'
      el.style.opacity = '1'
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => input.current?.focus({ preventScroll: true }), [])

  // Closing shrinks back into the box, then goes.
  useLayoutEffect(() => {
    if (!leaving) return
    const el = dialog.current
    if (el !== null && grows(origin)) {
      const from = el.getBoundingClientRect()
      if (from.width > 0 && from.height > 0) {
        el.style.transition =
          'transform var(--dur-palette-out) var(--ease), opacity var(--dur-micro) var(--ease)'
        el.style.transform = fromBox(origin, from)
        el.style.opacity = '0'
      }
    }
    const timer = window.setTimeout(onGone, leaveMs())
    return () => window.clearTimeout(timer)
  }, [leaving, origin, onGone])

  useEffect(() => {
    if (leaving) return
    function onKey(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [leaving, onClose])

  const selected = items.find((item) => item.id === pick)
  const at = selected === undefined ? -1 : items.indexOf(selected)
  useEffect(() => {
    if (pick === null) return
    document.getElementById(`${listId}-${pick}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [pick, listId])

  function go(item: Item): void {
    navigate(item.href)
    onClose()
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (items.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next =
        at === -1 ? (step === 1 ? 0 : items.length - 1) : (at + step + items.length) % items.length
      setPick(items[next]?.id ?? null)
    } else if (event.key === 'Tab') {
      // Everything else is out of reach while the palette is open, so the field keeps the focus.
      event.preventDefault()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const chosen = selected ?? doit.find((item) => item.kind === 'ask')
      if (chosen !== undefined) go(chosen)
    }
  }

  const offset = (list: Item[]): number => (list.length === 0 ? 0 : items.indexOf(list[0]!))
  const docItems = documents.state === 'ready' ? documents.items : []

  function row(item: Item, index: number, body: ReactNode, hint: ReactNode) {
    return (
      // The field keeps the keyboard; the option is chosen with the arrows or a click.
      // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
      <div
        key={item.id}
        id={optionId(item)}
        role="option"
        tabIndex={-1}
        aria-selected={selected === item}
        className={selected === item ? 'pal-row sel' : 'pal-row'}
        style={{ '--i': index } as CSSProperties}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => go(item)}
      >
        {body}
        {hint !== null && <span className="pal-hint">{hint}</span>}
      </div>
    )
  }

  function group(label: string, list: ReactNode) {
    const heading = `${listId}-${label.replace(/\s/g, '')}`
    return (
      <div role="group" aria-labelledby={heading} className="pal-group">
        <div id={heading} className="pal-label">
          {label}
        </div>
        {list}
      </div>
    )
  }

  const jumpAt = offset(jump)
  const docAt = documents.state === 'ready' ? offset(docItems) : 0
  const doAt = offset(doit)

  return (
    <>
      <div className="pal-scrim" aria-hidden="true" data-leaving={leaving} onClick={onClose} />
      <div
        ref={dialog}
        className="pal"
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
        aria-hidden={leaving || undefined}
        data-leaving={leaving}
      >
        <div className="pal-field">
          <Icon name="q" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-label="Search your documents, or type a command"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={selected !== undefined ? optionId(selected) : undefined}
            placeholder="Search your documents, or type a command"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setPick(null)
            }}
            onKeyDown={onKeyDown}
          />
          <kbd aria-hidden="true">esc</kbd>
        </div>
        <div id={listId} role="listbox" aria-label="Results" className="pal-list">
          {jump.length > 0 &&
            group(
              'Jump to',
              jump.map((item, i) =>
                row(
                  item,
                  jumpAt + i,
                  item.kind === 'person' ? (
                    <>
                      <Face person={item.mark} size="list" />
                      <span className="pal-text">{item.label}</span>
                    </>
                  ) : item.kind === 'area' ? (
                    <>
                      <Tile area={item.area} />
                      <span className="pal-text">{item.label}</span>
                    </>
                  ) : null,
                  item.kind === 'person' || item.kind === 'area' ? item.hint : null,
                ),
              ),
            )}
          {documents.state !== 'none' &&
            group(
              'Documents',
              documents.state === 'ready' ? (
                documents.items.length === 0 ? (
                  <p className="pal-note" aria-hidden="true">
                    No documents match.
                  </p>
                ) : (
                  docItems.map((item, i) => {
                    if (item.kind !== 'doc') return null
                    const { row: doc } = item
                    const owners = doc.people
                      .map((id) => marks.get(id))
                      .filter((mark) => mark !== undefined)
                    // The issuer or whatever else names the paper, the way a list row shows it; the date is
                    // on the right, once.
                    const detail = isCard(doc.doc_type)
                      ? undefined
                      : keyParts(doc, { dropRowDate: true }).find((part) => !part.identifier)?.text
                    return row(
                      item,
                      docAt + i,
                      <>
                        <Icon name="doc" />
                        <span className="pal-text">
                          {typeLabel(doc.doc_type)}
                          {detail !== undefined && ` · ${detail}`}
                        </span>
                      </>,
                      <>
                        <Owners people={owners} />
                        {doc.date !== null && ` · ${formatDate(doc.date)}`}
                      </>,
                    )
                  })
                )
              ) : documents.state === 'error' ? (
                <p className="pal-note" aria-hidden="true">
                  Could not load documents.
                </p>
              ) : (
                <p className="pal-note" aria-hidden="true">
                  Looking…
                </p>
              ),
            )}
          {group(
            'Do',
            doit.map((item, i) =>
              row(
                item,
                doAt + i,
                <>
                  <Icon name={item.kind === 'remind' ? 'bell' : 'arrow'} />
                  <span className="pal-text">{item.label}</span>
                </>,
                item.kind === 'ask' ? item.hint : null,
              ),
            ),
          )}
        </div>
        {/* Live regions that exist before their text changes, so each change is announced. The
            visible notes above are hidden from readers to avoid saying every line twice. */}
        <div role="status" aria-live="polite" className="visually-hidden">
          {documents.state === 'loading'
            ? 'Looking…'
            : documents.state === 'ready' && documents.items.length === 0
              ? 'No documents match.'
              : ''}
        </div>
        <div role="alert" className="visually-hidden">
          {documents.state === 'error' ? 'Could not load documents.' : ''}
        </div>
        <div className="pal-foot" aria-hidden="true">
          <span>↑↓ move</span>
          <span>↵ open</span>
          <span>esc close</span>
        </div>
      </div>
    </>
  )
}
