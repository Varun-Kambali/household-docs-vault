// What we have: one person's papers at a glance. What needs attention comes first, then one section
// for each area with a row for each document. The page is for reading: notes are changed in the
// viewer, and there is no primary button. The address is the state (/what-we-have/<person>), so
// each page can be bookmarked and Back works.
import { useEffect, useRef, useState, type MouseEvent } from 'react'

import { api } from '../api/client.ts'
import { AREAS } from '../app/areas.ts'
import { navigate } from '../app/location.ts'
import { Region } from '../app/Region.tsx'
import { hrefFor } from '../app/route.ts'
import { usePageTitle } from '../common/usePageTitle.ts'
import { usePeopleList } from '../common/usePeopleList.ts'
import { AttentionList } from './AttentionList.tsx'
import { ChecklistDialog } from './ChecklistDialog.tsx'
import { HaveRow } from './HaveRow.tsx'
import { useSummary } from './useSummary.ts'

const HOME = 'home'

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      target.closest('dialog') !== null)
  )
}

function go(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  navigate(href)
}

export function WhatWeHavePage({ person }: { person: string | null }) {
  const { people, error: peopleError, reload: reloadPeople } = usePeopleList()
  // The bare address opens on the first person; until they are known there is no page to read.
  const first = people?.[0]?.id ?? null
  const current = person ?? first
  const { summary, error, reload } = useSummary(current)
  const [checklist, setChecklist] = useState(false)
  const [pdf, setPdf] = useState<{ ok: boolean; text: string } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (person === null && first !== null) {
      navigate(hrefFor({ name: 'what', person: first }), { replace: true })
    }
  }, [person, first])

  // A line about the last Show the PDF belongs to the page it was for.
  useEffect(() => setPdf(null), [current])

  const order = [...(people ?? []).map((p) => p.id), HOME]
  useEffect(() => {
    if (current === null || people === null) return
    function onKey(event: KeyboardEvent): void {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return
      if (event.key !== '[' && event.key !== ']') return
      const at = order.indexOf(current ?? '')
      const next = order[at + (event.key === ']' ? 1 : -1)]
      if (at === -1 || next === undefined) return
      event.preventDefault()
      navigate(hrefFor({ name: 'what', person: next }))
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
    // `order` is rebuilt on each render from `people`, which is what this depends on.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [current, people])

  // Arrow keys move through the rows' links, as on Coming up.
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return
      const on = event.target instanceof HTMLElement ? event.target : null
      if (on === null || !on.classList.contains('have-kind')) return
      const links = [...document.querySelectorAll<HTMLElement>('a.have-kind')]
      const at = links.indexOf(on)
      const next =
        links[Math.max(0, Math.min(links.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]
      event.preventDefault()
      next?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  usePageTitle(summary !== null ? `What we have: ${summary.name}` : 'What we have')

  async function showPdf(id: string): Promise<void> {
    setPdf(null)
    try {
      await api<void>(`/v1/people/${encodeURIComponent(id)}/what-we-have/reveal`, {
        method: 'POST',
      })
      setPdf({ ok: true, text: 'Opened the folder.' })
    } catch (reason) {
      setPdf({ ok: false, text: (reason as Error).message })
    }
  }

  const failure = current === null ? peopleError : error
  const state =
    summary !== null
      ? summary.attention.length === 0 && summary.groups.length === 0
        ? 'empty'
        : 'full'
      : failure !== null
        ? 'error'
        : 'loading'
  const rowsOf = (id: string) => summary?.groups.find((g) => g.area === id)?.rows ?? []

  return (
    <>
      <div className="have-title">
        <h1 tabIndex={-1} ref={heading}>
          What we have
        </h1>
        {summary !== null && (
          <button type="button" className="link-button" onClick={() => setChecklist(true)}>
            Edit checklist
          </button>
        )}
      </div>
      {people !== null && (
        <nav className="have-people" aria-label="Whose papers">
          <ul>
            {[...people, { id: HOME, name: 'Home' }].map((p) => {
              const href = hrefFor({ name: 'what', person: p.id })
              return (
                <li key={p.id}>
                  <a
                    href={href}
                    aria-current={p.id === current ? 'page' : undefined}
                    onClick={(event) => go(event, href)}
                  >
                    {p.name}
                  </a>
                </li>
              )
            })}
          </ul>
        </nav>
      )}
      <Region
        state={state === 'empty' || state === 'full' ? 'full' : state}
        what="the page"
        error={failure ?? undefined}
      >
        {summary !== null && state === 'empty' && (
          <p className="region-empty">Nothing on file for {summary.name} yet.</p>
        )}
        {summary !== null && state === 'full' && (
          <>
            <AttentionList rows={summary.attention} name={summary.name} today={summary.generated} />
            {AREAS.filter((area) => rowsOf(area.id).length > 0).map((area) => (
              <section key={area.id} className="have-section" aria-labelledby={`have-${area.id}`}>
                <h2 id={`have-${area.id}`}>{area.label}</h2>
                <ul className="have-rows">
                  {rowsOf(area.id).map((row, at) => (
                    <HaveRow
                      key={`${row.document_id ?? row.doc_type}-${at}`}
                      row={row}
                      today={summary.generated}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </Region>
      {summary === null && failure !== null && (
        <button
          type="button"
          className="button have-retry"
          onClick={() => (current === null ? reloadPeople() : reload())}
        >
          Try again
        </button>
      )}
      {summary !== null && (
        <div className="have-pdf">
          <p className="have-path">{summary.pdf_path}</p>
          <div className="have-pdf-line">
            <button
              type="button"
              className="button"
              onClick={() => void showPdf(summary.person_id)}
            >
              Show the PDF
            </button>
            {pdf !== null &&
              (pdf.ok ? (
                <output className="reveal-note">{pdf.text}</output>
              ) : (
                <p className="region-error" role="alert">
                  {pdf.text}
                </p>
              ))}
          </div>
        </div>
      )}
      {summary !== null && (
        <ChecklistDialog
          open={checklist}
          personId={summary.person_id}
          personName={summary.name}
          onClose={() => setChecklist(false)}
          onSaved={reload}
        />
      )}
    </>
  )
}
