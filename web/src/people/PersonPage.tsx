// One person's page: who they are and how many papers they have, what needs attention (the same
// tickets as Home, kept to this person), then their papers as cards, one grid for each area.
// Notes are changed in the viewer. The household itself is a person page too (/people/home).
// The address is the state, so each page can be bookmarked and Back works.
import { useMemo, useState } from 'react'

import { api } from '../api/client.ts'
import { AREAS } from '../app/areas.ts'
import { Region } from '../app/Region.tsx'
import { hrefFor } from '../app/route.ts'
import { Face } from '../common/Person.tsx'
import { HOME_ID, marksOf } from '../common/personColour.ts'
import { usePageTitle } from '../common/usePageTitle.ts'
import { usePeopleList } from '../common/usePeopleList.ts'
import { COLUMNS, type Column, type TicketData } from '../home/board.ts'
import { go } from '../home/go.ts'
import { RecentCard } from '../home/RecentCard.tsx'
import { Ticket } from '../home/Ticket.tsx'
import { useBoard } from '../home/useBoard.ts'
import { useTicketFlow } from '../home/useTicketFlow.ts'
import { ChecklistDialog } from './ChecklistDialog.tsx'
import { paperWords, titleOf } from './paperWords.ts'
import { useSummary } from './useSummary.ts'

const NO_PDF = 'No What we have page yet. It is written after the next filing or tonight.'

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export function PersonPage({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { people, error: peopleError, reload: reloadPeople } = usePeopleList()
  const marks = useMemo(() => marksOf(Array.isArray(people) ? people : []), [people])
  const mark = people === null && id !== HOME_ID ? undefined : marks.get(id)
  const { summary, error, reload } = useSummary(id)
  const { board, errors, notes, retry } = useBoard()
  const tickets = useTicketFlow(() => onChanged?.())
  const [checklist, setChecklist] = useState(false)
  const [pdfNote, setPdf] = useState<{ person: string; ok: boolean; text: string } | null>(null)

  const name = summary?.name ?? mark?.name ?? null
  usePageTitle(name === null ? null : id === HOME_ID ? 'Home papers' : name)

  // This person's tickets: they are among the owners (a guess counts). A ticket that was dealt with
  // leaves a line behind and no longer needs anyone.
  const mine: TicketData[] =
    board === null
      ? []
      : COLUMNS.flatMap(({ id: column }) => board[column]).filter(
          (t) => t.owners.includes(id) && !tickets.gone.has(t.key),
        )
  const needing = mine.filter((t) => !tickets.lines.has(t.key)).length
  const failing = [...new Set([...Object.keys(errors), ...Object.keys(notes)])] as Column[]
  const problem = failing.length > 0 ? (errors[failing[0]!] ?? notes[failing[0]!]) : undefined

  const papers = (summary?.groups ?? []).map((g) => ({
    area: g.area,
    rows: g.rows.filter((row) => row.document_id !== null),
  }))
  const paperCount = new Set(papers.flatMap((g) => g.rows.map((r) => r.document_id))).size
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

  if (people === null && peopleError !== null) {
    return (
      <div className="person-page home">
        <h1 tabIndex={-1}>Papers</h1>
        <p className="region-error" role="alert">
          {peopleError}
        </p>
        <button type="button" className="b s" onClick={reloadPeople}>
          Try again
        </button>
      </div>
    )
  }
  if (people !== null && mark === undefined) {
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
        </div>
        <div className="pp-actions">
          {name !== null && (
            <button type="button" className="b s" onClick={() => setChecklist(true)}>
              Checklist
            </button>
          )}
          {summary?.pdf_exists === true && (
            <button type="button" className="b s" onClick={() => void showPdf()}>
              What we have (PDF)
            </button>
          )}
        </div>
      </header>
      {summary !== null && (
        <div className="pp-pdf">
          {summary.pdf_exists ? (
            <p className="pp-path">{summary.pdf_path}</p>
          ) : (
            <p className="pp-path">{NO_PDF}</p>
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

      <section className="pp-section" aria-labelledby="pp-attention">
        <h2 id="pp-attention" className="secth">
          Needs attention
        </h2>
        {problem !== undefined && (
          <div className="col-error">
            <p role="alert">{problem}</p>
            <button
              type="button"
              className="b s"
              onClick={() => failing.forEach((column) => retry(column))}
            >
              Try again
            </button>
          </div>
        )}
        {board === null ? (
          problem === undefined && (
            <p className="home-wait" aria-busy="true">
              Loading what needs attention.
            </p>
          )
        ) : mine.length === 0 ? (
          failing.length === 0 && <p className="col-empty">Nothing needs attention.</p>
        ) : (
          <ul className="pp-needs">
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
          mark !== undefined &&
          AREAS.map((area) => ({
            area,
            rows: papers.find((g) => g.area === area.id)?.rows ?? [],
          }))
            .filter(({ rows }) => rows.length > 0)
            .map(({ area, rows }) => (
              <section key={area.id} className="pp-section" aria-labelledby={`pp-${area.id}`}>
                <div className="pp-areah">
                  <h2 id={`pp-${area.id}`} className="secth">
                    {area.label}
                  </h2>
                  <span className="pp-n">{rows.length}</span>
                </div>
                <ul className="grid">
                  {rows.map((row, at) => (
                    <RecentCard
                      key={`${row.document_id}-${at}`}
                      card={{
                        documentId: row.document_id!,
                        title: titleOf(row),
                        people: [id],
                        when: paperWords(row, summary.generated),
                      }}
                      owners={[mark]}
                      dim={false}
                    />
                  ))}
                </ul>
              </section>
            ))}
      </Region>
      {summary === null && error !== null && (
        <button type="button" className="b s" onClick={reload}>
          Try again
        </button>
      )}
      {name !== null && (
        <ChecklistDialog
          open={checklist}
          personId={id}
          personName={name}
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
