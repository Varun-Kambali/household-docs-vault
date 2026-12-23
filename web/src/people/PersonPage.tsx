// One person's page: who they are and how many papers they have, what needs attention (the same
// tickets as Home, kept to this person), then their papers as cards, one grid for each area.
// Notes are changed in the viewer. The household itself is a person page too (/people/home).
// The address is the state, so each page can be bookmarked and Back works.
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import { AREAS } from '../app/areas.ts'
import { Icon } from '../app/icons.tsx'
import { Region } from '../app/Region.tsx'
import { navigate } from '../app/location.ts'
import { isMacHost } from '../app/macHost.ts'
import { hrefFor } from '../app/route.ts'
import { Face } from '../common/Person.tsx'
import { HOME_ID, marksOf } from '../common/personColour.ts'
import { usePageTitle } from '../common/usePageTitle.ts'
import { usePeopleList } from '../common/usePeopleList.ts'
import { COLUMNS, type Column, nomineeTickets, type TicketData } from '../home/board.ts'
import { go } from '../home/go.ts'
import { RecentCard } from '../home/RecentCard.tsx'
import { Ticket } from '../home/Ticket.tsx'
import { useBoard } from '../home/useBoard.ts'
import { useTicketFlow } from '../home/useTicketFlow.ts'
import { ChecklistDialog } from './ChecklistDialog.tsx'
import { PaperDetails } from './PaperDetails.tsx'
import { paperLine, titleOf } from './paperWords.ts'
import { useSummary } from './useSummary.ts'

const NO_PDF = 'No What we have page yet. It is written after the next filing or tonight.'

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      target.closest('dialog') !== null)
  )
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export function PersonPage({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { people, error: peopleError, reload: reloadPeople } = usePeopleList()
  const marks = useMemo(() => marksOf(Array.isArray(people) ? people : []), [people])
  const mark = people === null && id !== HOME_ID ? undefined : marks.get(id)
  const { summary, error: readError, reload } = useSummary(id)
  // Until the household is known, a refused read may only mean the id is not in it: wait, so the
  // refusal's detail does not flash before the not-found page.
  const error = people === null && peopleError === null && id !== HOME_ID ? null : readError
  const { board, errors, notes, retry, busy } = useBoard()
  const tickets = useTicketFlow(() => onChanged?.())
  const [checklist, setChecklist] = useState(false)
  const [pdfNote, setPdf] = useState<{ person: string; ok: boolean; text: string } | null>(null)

  const name = summary?.name ?? mark?.name ?? null
  const unknown = people !== null && mark === undefined
  usePageTitle(
    unknown
      ? 'Not in this household'
      : name === null
        ? null
        : id === HOME_ID
          ? 'Home papers'
          : name,
  )

  // This person's tickets: they are among the owners (a guess counts). A ticket that was dealt with
  // leaves a line behind and no longer needs anyone.
  const mine: TicketData[] =
    board === null
      ? []
      : [
          ...COLUMNS.flatMap(({ id: column }) => board[column]).filter((t) =>
            t.owners.includes(id),
          ),
          // A policy with no nominee found is read from this page's own summary.
          ...(summary === null ? [] : nomineeTickets(summary)),
        ].filter((t) => !tickets.gone.has(t.key))
  const needing = mine.filter((t) => !tickets.lines.has(t.key)).length
  const failing = [...new Set([...Object.keys(errors), ...Object.keys(notes)])] as Column[]
  const problem = failing.length > 0 ? (errors[failing[0]!] ?? notes[failing[0]!]) : undefined
  const retrying = failing.some((column) => busy[column] === true)

  // When a Try again was pressed with the keyboard on it, the button goes once the read works, so
  // the keyboard moves to the part that was read (the same as Home does). A read that fails again
  // leaves the button, and a later read must not take the focus.
  const refocus = useRef<'needs' | 'papers' | null>(null)
  useEffect(() => {
    if (refocus.current === 'needs') {
      if (retrying) return
      if (failing.length === 0) document.getElementById('pp-attention')?.focus()
      refocus.current = null
    } else if (refocus.current === 'papers') {
      if (summary !== null) document.querySelector<HTMLElement>('.person-page h1')?.focus()
      if (summary !== null || error !== null) refocus.current = null
    }
  })

  const papers = (summary?.groups ?? []).map((g) => ({
    area: g.area,
    rows: g.rows.filter((row) => row.document_id !== null),
  }))
  const onFile = useMemo(
    () =>
      new Set(
        (summary?.groups ?? [])
          .flatMap((g) => g.rows)
          .filter((row) => row.document_id !== null)
          .map((row) => row.doc_type),
      ),
    [summary],
  )
  const paperCount = new Set(papers.flatMap((g) => g.rows.map((r) => r.document_id))).size
  // [ and ] go to the previous and next person: the household's people, then Home papers.
  useEffect(() => {
    if (people === null) return
    const order = [...people.map((p) => p.id), HOME_ID]
    function onKey(event: KeyboardEvent): void {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return
      if (event.key !== '[' && event.key !== ']') return
      const at = order.indexOf(id)
      const next = order[at + (event.key === ']' ? 1 : -1)]
      if (at === -1 || next === undefined) return
      event.preventDefault()
      navigate(hrefFor({ name: 'person', id: next }))
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [id, people])

  const pdf = pdfNote !== null && pdfNote.person === id ? pdfNote : null

  async function showPdf(): Promise<void> {
    setPdf(null)
    try {
      await api<void>(`/v1/people/${encodeURIComponent(id)}/what-we-have/reveal`, {
        method: 'POST',
      })
      setPdf({ person: id, ok: true, text: 'Opened the folder.' })
    } catch (reason) {
      setPdf({ person: id, ok: false, text: (reason as Error).message })
    }
  }

  if (unknown) {
    return (
      <div className="person-page home">
        <h1 tabIndex={-1}>Not in this household</h1>
        <p>That person is not in this household.</p>
        <p>
          <a href={hrefFor({ name: 'home' })} onClick={go(hrefFor({ name: 'home' }))}>
            Home
          </a>
        </p>
      </div>
    )
  }

  const counts =
    summary === null
      ? ''
      : [
          plural(paperCount, 'paper', 'papers'),
          board !== null && failing.length === 0
            ? `${needing} ${needing === 1 ? 'needs' : 'need'} attention`
            : '',
        ]
          .filter((part) => part !== '')
          .join(' · ')

  return (
    <div className="person-page home">
      <header className="pp-head">
        {mark !== undefined && <Face person={mark} size="page" />}
        <div className="pp-who">
          <h1 tabIndex={-1}>{id === HOME_ID ? 'Home papers' : (name ?? '')}</h1>
          <p className="pp-counts">{counts}</p>
          {peopleError !== null && people === null && (
            <p className="pp-people-error">
              <span role="alert">The people could not be read. {peopleError}</span>{' '}
              <button type="button" className="b s" onClick={reloadPeople}>
                Try again
              </button>
            </p>
          )}
        </div>
        <div className="pp-actions">
          {name !== null && (
            <button type="button" className="b s" onClick={() => setChecklist(true)}>
              Checklist
            </button>
          )}
          {name !== null && id !== HOME_ID && (
            <a className="b s" href={hrefFor({ name: 'household' })} onClick={go('/people')}>
              Change name
            </a>
          )}
          {summary?.pdf_exists === true && isMacHost(window.location.hostname) && (
            <button
              type="button"
              className="b s"
              aria-label="What we have, as a PDF"
              onClick={() => void showPdf()}
            >
              <Icon name="doc" />
              <span>What we have</span>
            </button>
          )}
        </div>
      </header>
      {summary !== null && (
        <div className="pp-pdf">
          {summary.pdf_exists ? (
            <p className="pp-path">The PDF is in Drive at {summary.pdf_path}.</p>
          ) : (
            <p className="pp-nopdf">{NO_PDF}</p>
          )}
          {pdf !== null &&
            (pdf.ok ? (
              <output className="reveal-note">{pdf.text}</output>
            ) : (
              <p className="region-error" role="alert">
                {pdf.text}
              </p>
            ))}
        </div>
      )}

      <section
        className="pp-section group"
        data-status={needing > 0 ? 'answer' : board === null ? undefined : 'done'}
        aria-labelledby="pp-attention"
      >
        <div className="group-head">
          <span className="group-tile" aria-hidden="true">
            <Icon name={needing > 0 || board === null ? 'bell' : 'check'} />
          </span>
          <h2 id="pp-attention" tabIndex={-1}>
            Needs attention
          </h2>
          <span className="group-count">
            {board !== null && failing.length === 0 ? needing : ''}
          </span>
        </div>
        {problem !== undefined && (
          <div className="col-error">
            <p role="alert">{problem}</p>
            <button
              type="button"
              className="b s"
              aria-disabled={retrying || undefined}
              onClick={(event) => {
                if (retrying) return
                if (document.activeElement === event.currentTarget) refocus.current = 'needs'
                failing.forEach((column) => retry(column))
              }}
            >
              Try again
            </button>
          </div>
        )}
        {board === null ? (
          problem === undefined && (
            <div className="group-rows">
              <p className="home-wait" aria-busy="true">
                Loading what needs attention.
              </p>
            </div>
          )
        ) : mine.length === 0 ? (
          failing.length === 0 && (
            <div className="group-rows">
              <p className="col-empty">Nothing needs attention.</p>
            </div>
          )
        ) : (
          <ul className="group-rows pp-needs">
            {mine.map((ticket) => (
              <Ticket
                key={ticket.key}
                ticket={ticket}
                owners={ticket.owners.flatMap((o) => {
                  const m = marks.get(o)
                  return m === undefined ? [] : [m]
                })}
                dim={false}
                line={tickets.lines.get(ticket.key)}
                busy={tickets.busy.has(ticket.key)}
                problem={tickets.problems.get(ticket.key)}
                flung={tickets.flung.get(ticket.key)}
                onAct={tickets.act}
                onLanded={tickets.landed}
                onUndo={tickets.undo}
              />
            ))}
          </ul>
        )}
      </section>

      <Region
        state={summary !== null ? 'full' : error !== null ? 'error' : 'loading'}
        what="the papers"
        error={error ?? undefined}
      >
        {summary !== null && paperCount === 0 && <p className="col-empty">No papers yet.</p>}
        {summary !== null &&
          AREAS.map((area) => ({
            area,
            rows: papers.find((g) => g.area === area.id)?.rows ?? [],
          }))
            .filter(({ rows }) => rows.length > 0)
            .map(({ area, rows }) => (
              <section key={area.id} className="pp-section group" aria-labelledby={`pp-${area.id}`}>
                <div className="group-head">
                  <span
                    className="group-tile"
                    style={
                      {
                        '--status-soft': `var(--color-area-${area.id})`,
                        '--status-ink': `var(--color-area-${area.id}-ink)`,
                      } as CSSProperties
                    }
                    aria-hidden="true"
                  >
                    <Icon name={area.icon} />
                  </span>
                  <h2 id={`pp-${area.id}`}>{area.label}</h2>
                  <span className="group-count">{rows.length}</span>
                </div>
                <ul className="group-rows grid">
                  {rows.map((row, at) => (
                    <RecentCard
                      key={`${row.document_id}-${at}`}
                      card={{
                        documentId: row.document_id!,
                        title: titleOf(row),
                        people: [id],
                        when: paperLine(row, summary.generated),
                      }}
                      owners={mark === undefined ? [] : [mark]}
                      dim={false}
                      extra={<PaperDetails row={row} />}
                    />
                  ))}
                </ul>
              </section>
            ))}
      </Region>
      {summary === null && error !== null && (
        <button
          type="button"
          className="b s"
          onClick={(event) => {
            if (document.activeElement === event.currentTarget) refocus.current = 'papers'
            reload()
          }}
        >
          Try again
        </button>
      )}
      {name !== null && (
        <ChecklistDialog
          open={checklist}
          personId={id}
          personName={name}
          onFile={onFile}
          locked={summary?.locked}
          onClose={() => setChecklist(false)}
          onSaved={() => {
            reload()
            retry('missing')
          }}
        />
      )}
    </div>
  )
}
