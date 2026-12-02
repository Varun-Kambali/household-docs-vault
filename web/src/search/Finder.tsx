// The quick finder: a listbox the search box drives. Focus stays in the box; the active row is
// named by aria-activedescendant. One line a row: the kind of document, the people, the key
// fields (an ID number as its last four) and where it is filed. Matched words are bold.
import type { ReactNode } from 'react'

import type { RowOut } from '../api/types.ts'
import { FINDER_ID, optionId } from './finderIds.ts'
import { CARD_NOTE, isCard, typeLabel } from '../common/labels.ts'
import { NamedDot } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'
import { keyParts } from './rowText.ts'

function words(prompt: string): string[] {
  return prompt
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((word) => word.length >= 2)
}

export function Highlight({ text, prompt }: { text: string; prompt: string }): ReactNode {
  const found = words(prompt)
  if (found.length === 0) return text
  const pattern = new RegExp(
    `(${found.map((w) => w.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|')})`,
    'giu',
  )
  return text
    .split(pattern)
    .map((part, index) => (index % 2 === 1 ? <strong key={index}>{part}</strong> : part))
}

export function Finder({
  rows,
  prompt,
  people,
  active,
  onOpen,
}: {
  rows: RowOut[]
  prompt: string
  people: ReadonlyMap<string, PersonMark>
  active: number
  onOpen: (row: RowOut) => void
}) {
  return (
    // The search box keeps the focus and names the active row, so the rows need no key handlers.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role, jsx-a11y/prefer-tag-over-role
    <ul id={FINDER_ID} className="finder" role="listbox" aria-label="Matching files">
      {rows.map((row, index) => {
        const owners = row.people.map((id) => people.get(id)).filter((mark) => mark !== undefined)
        const detail = isCard(row.doc_type) ? [CARD_NOTE] : keyParts(row)
        return (
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
          <li
            key={row.document_id}
            id={optionId(index)}
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role, jsx-a11y/prefer-tag-over-role
            role="option"
            aria-selected={index === active}
            className="finder-row"
            data-active={index === active}
            onClick={() => onOpen(row)}
          >
            <span className="finder-type">
              <Highlight text={typeLabel(row.doc_type)} prompt={prompt} />
            </span>
            <span className="finder-people">
              {owners.map((owner) => (
                <NamedDot key={owner.id} person={owner}>
                  <Highlight text={owner.short} prompt={prompt} />
                </NamedDot>
              ))}
            </span>
            <span className="finder-fields">
              {detail.map((part) => {
                const text = typeof part === 'string' ? part : part.text
                const mono = typeof part !== 'string' && part.identifier
                return (
                  <span
                    key={typeof part === 'string' ? part : part.name}
                    className={mono ? 'key-part identifier' : 'key-part'}
                  >
                    <Highlight text={text} prompt={prompt} />
                  </span>
                )
              })}
            </span>
            <span className="finder-path" title={row.rel_path}>
              <Highlight text={row.rel_path} prompt={prompt} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}
