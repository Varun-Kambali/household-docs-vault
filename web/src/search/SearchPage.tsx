// The Search screen: the box, the quick finder under it, and (when the full search lands) the
// answer beside its page. Results are a function of the prompt, which lives in the address.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import type { ListOut, RowOut } from '../api/types.ts'
import { navigate } from '../app/location.ts'
import { PhoneThemeSwitch } from '../app/PhoneThemeSwitch.tsx'
import { hrefFor } from '../app/route.ts'
import { Region } from '../app/Region.tsx'
import { maskCards } from '../common/maskCards.ts'
import { usePageTitle } from '../common/usePageTitle.ts'
import { usePersonMarks } from '../common/personColour.ts'
import { usePhone } from '../common/usePhone.ts'
import { useReveal } from '../common/useReveal.ts'
import { AnswerPanel } from './AnswerPanel.tsx'
import { Finder } from './Finder.tsx'
import { FINDER_ID, optionId } from './finderIds.ts'
import { ListPanel } from './ListPanel.tsx'
import { type ListQuery, fromQuery, listKey } from './listQuery.ts'
import { NoAnswer } from './NoAnswer.tsx'
import { openRow } from './openAt.ts'
import { Sentence } from './Sentence.tsx'
import { useList } from './useList.ts'
import { useSearch } from './useSearch.ts'

export const KEYWORD_ONLY = "Searching by keyword only: the local model isn't running."

export const INDEX_STALE =
  'The search index was made with another model. Searching by keyword until it is rebuilt.'

export const MODEL_OFF =
  "Reading prompts needs the local model, which isn't running. Showing keyword matches."

export function SearchPage({ q, list }: { q: string; list?: ListQuery }) {
  const box = useRef<HTMLInputElement>(null)
  const phone = usePhone()
  const people = usePersonMarks()
  // A list in the address wins over a prompt beside it: the prompt stays in the box and the
  // address, but is not searched.
  const { state, runFull, reset, change } = useSearch(list !== undefined ? '' : q)
  const { state: revealed, reveal, clear } = useReveal()
  // The active row belongs to the list it was chosen in; a new list starts with none.
  const [cursor, setCursor] = useState<{ list: unknown; index: number }>({ list: null, index: -1 })

  // On opening, the box takes the keyboard.
  useEffect(() => {
    box.current?.focus()
  }, [])

  // A note about one prompt's file does not outlive the prompt.
  useEffect(() => {
    clear()
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [q, clear])

  // A prompt the model read as a list shows as a list, with its sentence to adjust. A list in the
  // address (a changed or linked one) is fetched by its own query and the model is not asked.
  const seed = useMemo<ListOut | null>(() => {
    const full = state.full
    if (full?.query?.intent !== 'list' || !full.sentence) return null
    return { rows: full.rows, sentence: full.sentence, query: full.query }
  }, [state.full])
  const listing = list !== undefined || seed !== null
  const listState = useList({
    source: list ?? null,
    scope: list !== undefined ? listKey(list) : `q:${q.trim()}`,
    seed: list !== undefined ? null : seed,
    onApplied: (query) => navigate(hrefFor({ name: 'search', q: '', list: query })),
  })

  const shown = state.full ?? state.quick
  const answer = state.full?.answer ?? null
  const none = state.full?.no_answer ?? null
  const closest = none !== null ? new Set(none.closest) : null
  const all = shown?.rows ?? []
  const rows = listing
    ? []
    : closest !== null && all.some((r) => closest.has(r.rel_path))
      ? all.filter((r) => closest.has(r.rel_path))
      : all
  const prompt = q.trim()
  const off = shown?.reading === 'off'
  // The model-off line already says the matches are by keyword; a second line would only repeat it.
  const keywordOnly = !off && shown !== null && shown.vectors !== 'on'
  const active = cursor.list === shown ? cursor.index : -1
  usePageTitle(list !== undefined || prompt === '' ? 'Search' : prompt)
  const reading =
    state.full?.sentence != null && state.full.query != null ? (
      <Sentence
        sentence={state.full.sentence}
        newest={state.full.query.newest}
        query={fromQuery(state.full.query)}
        unread={state.full.query.unread}
        updating={state.changing}
        onChange={change}
      />
    ) : null

  function open(row: RowOut): void {
    navigate(openRow(row))
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    const last = rows.length - 1
    if (event.key === 'Escape' && q !== '') {
      reset()
      navigate(hrefFor({ name: 'search', q: '' }), { replace: true })
    } else if (event.key === 'ArrowDown' && rows.length > 0) {
      event.preventDefault()
      setCursor({ list: shown, index: Math.min(active + 1, last) })
    } else if (event.key === 'ArrowUp' && rows.length > 0) {
      event.preventDefault()
      setCursor({ list: shown, index: Math.max(active - 1, 0) })
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[active]
      // Ctrl+Enter works on the Mac too, as well as Cmd+Enter; the plan only needs Ctrl off the Mac.
      if (event.metaKey || event.ctrlKey) {
        const target = row ?? rows[0]
        if (target !== undefined) reveal(target.document_id, target.drive_path)
      } else if (row !== undefined) open(row)
      else if (prompt !== '' && list === undefined) {
        runFull()
        // On a phone the keyboard would cover the answer; on the Mac the field keeps the focus.
        if (phone) box.current?.blur()
      }
    }
  }

  const rowOf = (id: string): RowOut | undefined => all.find((r) => r.document_id === id)
  const phase =
    state.error !== null
      ? 'error'
      : prompt === '' && !listing
        ? 'idle'
        : shown === null
          ? 'loading'
          : rows.length === 0
            ? 'empty'
            : 'full'

  return (
    <div className="search-page">
      <div className="page-head">
        <h1 tabIndex={-1}>Search</h1>
        <PhoneThemeSwitch />
      </div>
      <input
        ref={box}
        className="prompt"
        type="search"
        enterKeyHint="search"
        name="q"
        autoComplete="off"
        role="combobox"
        aria-expanded={rows.length > 0}
        aria-autocomplete="list"
        aria-label="Ask about your documents"
        aria-controls={rows.length > 0 ? FINDER_ID : undefined}
        aria-activedescendant={active >= 0 && active < rows.length ? optionId(active) : undefined}
        placeholder="Search your documents"
        value={q}
        onChange={(event) => {
          if (event.target.value.trim() === '') reset()
          // The old prompt's rows are not the new prompt's: Enter must not open one of them.
          setCursor({ list: null, index: -1 })
          navigate(hrefFor({ name: 'search', q: maskCards(event.target.value) }), {
            replace: true,
          })
        }}
        onKeyDown={onKeyDown}
      />
      {off && <p className="hint model-off">{MODEL_OFF}</p>}
      {keywordOnly && (
        <p className="hint model-off">{shown?.vectors === 'stale' ? INDEX_STALE : KEYWORD_ONLY}</p>
      )}
      {phase === 'idle' && (
        <p className="hint">Ask in a few words. Name a person, a kind of document or a date.</p>
      )}
      {state.fullError !== null && state.fullError !== state.error && (
        <p className="region-error" role="alert">
          {state.fullError}
        </p>
      )}
      {state.reading && <output className="region-note">Reading your question</output>}
      {!listing && answer !== null && (
        <AnswerPanel
          key={`${answer.document_id}-${answer.field}-${answer.text}`}
          answer={answer}
          row={rowOf(answer.document_id)}
          owners={(rowOf(answer.document_id)?.people ?? []).flatMap((id) => people.get(id) ?? [])}
          reading={reading}
          onReveal={(row) => reveal(row.document_id, row.drive_path)}
        />
      )}
      {!listing && none !== null && (
        <NoAnswer
          reason={none.reason}
          unread={state.full?.query?.unread ?? []}
          hasRows={rows.length > 0}
          reading={reading}
        />
      )}
      {listing && <ListPanel list={listState} people={people} empty="No documents match this." />}
      {!listing && phase !== 'idle' && (
        <Region
          state={
            phase === 'error'
              ? 'error'
              : phase === 'loading'
                ? 'loading'
                : phase === 'empty'
                  ? 'empty'
                  : 'full'
          }
          what="matching files"
          empty="No file matches that."
          error={state.error ?? undefined}
        >
          <Finder rows={rows} prompt={prompt} people={people} active={active} onOpen={open} />
        </Region>
      )}
      {revealed.kind !== 'idle' &&
        (revealed.kind === 'ok' ? (
          <output className="reveal-note">{revealed.text}</output>
        ) : (
          <p className="region-error" role="alert">
            {revealed.text}
          </p>
        ))}
    </div>
  )
}
