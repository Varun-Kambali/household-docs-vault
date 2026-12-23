// The household: who is in it, how many papers each person has, and the other names printed on
// them. Adding, changing and taking out a person each open a sheet. A new name, or giving papers
// to someone else, moves files in Drive one by one; the Mac does that in the background and this
// screen counts down while it does.
import { useEffect, useMemo, useRef, useState } from 'react'

import { Icon } from '../app/icons.tsx'
import { Region } from '../app/Region.tsx'
import type { PersonOut } from '../api/types.ts'
import { Face } from '../common/Person.tsx'
import { marksOf } from '../common/personColour.ts'
import { Sheet } from '../common/Sheet.tsx'
import { usePeopleList } from '../common/usePeopleList.ts'
import { PersonForm, RemoveForm } from './PersonForm.tsx'
import { papersOf } from './words.ts'

const LOOK_AGAIN_MS = 2000

type Open = { what: 'add' } | { what: 'change' | 'remove'; id: string }

function countWords({ papers, moving }: PersonOut): string {
  // Their folder, not every paper that names them: the menu counts those, and this is what moves.
  const has = `${papers === 0 ? 'No papers' : papersOf(papers)} in their folder`
  return moving > 0 ? `${has}, ${moving} still to move` : has
}

export function HouseholdPage({ onChanged }: { onChanged: () => void }) {
  const { people, error, reload } = usePeopleList()
  const marks = useMemo(() => marksOf(people ?? []), [people])
  const [open, setOpen] = useState<Open | null>(null)
  const [note, setNote] = useState('')
  const [late, setLate] = useState<string | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  const moving = (people ?? []).reduce((sum, person) => sum + person.moving, 0)
  useEffect(() => {
    if (moving === 0 || error !== null) return // it is read again once the Mac is back
    const timer = setTimeout(reload, LOOK_AGAIN_MS)
    return () => clearTimeout(timer)
    // Each answer starts the next wait.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [people, error, moving, reload])

  // The papers have reached their folders: the counts on the other screens follow.
  const changed = useRef(onChanged)
  const were = useRef(0)
  useEffect(() => {
    changed.current = onChanged
  })
  useEffect(() => {
    if (were.current > 0 && moving === 0) changed.current()
    were.current = moving
  }, [moving])

  function show(next: Open, from: HTMLElement): void {
    opener.current = from
    setNote('')
    setLate(null)
    setOpen(next)
  }
  function done(words: string): void {
    // Only the sheet this came from: another may have been opened while the Mac was working.
    setOpen((now) => (now === open ? null : now))
    setNote(words)
    onChanged()
  }

  // Someone removed from another device while their sheet is open: there is nothing left to change.
  const chosen =
    open === null || open.what === 'add' ? null : (people?.find((p) => p.id === open.id) ?? null)
  const title =
    open === null || (open.what !== 'add' && chosen === null)
      ? null
      : open.what === 'add'
        ? 'Add someone'
        : open.what === 'change'
          ? `Change ${chosen!.name}`
          : `Remove ${chosen!.name}?`
  const forms = { onDone: done, onLate: setLate }

  return (
    <div className="household-page">
      <h1 tabIndex={-1}>Household</h1>
      <p className="household-lead">
        Arca files each paper in a folder with the name of the person it belongs to. Papers that
        belong to everyone go to Home. The menu counts every paper that names someone, so its number
        can be higher than the one here.
      </p>
      <output className="household-said" aria-live="polite">
        {note}
      </output>
      {late !== null && (
        <p className="region-error" role="alert">
          {late}
        </p>
      )}
      {error !== null && (
        <div className="household-unread">
          <p className="region-error" role="alert">
            {error}
          </p>
          <button type="button" className="button" onClick={reload}>
            Try again
          </button>
        </div>
      )}
      {(people !== null || error === null) && (
        <Region state={people === null ? 'loading' : 'full'} what="the household">
          <section className="group household-sheet" aria-labelledby="household-people">
            <div className="group-head">
              <span className="group-tile" aria-hidden="true">
                <Icon name="people" />
              </span>
              <h2 id="household-people">People</h2>
              <span className="group-count">{people?.length}</span>
            </div>
            {people?.length === 0 ? (
              <p className="household-empty">
                Nobody is here yet. Add the people whose papers Arca will file, with their names as
                they are printed on them.
              </p>
            ) : (
              <ul className="group-rows">
                {people?.map((person) => (
                  <li key={person.id} className="household-person">
                    <Face person={marks.get(person.id)!} size="list" />
                    <div className="household-main">
                      <span className="household-name">{person.name}</span>
                      <span className="household-count">{countWords(person)}</span>
                      {person.aliases.length > 0 && (
                        <span className="household-also">
                          Also printed as {person.aliases.join(', ')}
                        </span>
                      )}
                    </div>
                    <div className="household-actions">
                      <button
                        type="button"
                        className="button"
                        aria-label={`Change ${person.name}`}
                        onClick={(event) =>
                          show({ what: 'change', id: person.id }, event.currentTarget)
                        }
                      >
                        Change
                      </button>
                      <button
                        type="button"
                        className="button"
                        aria-label={`Remove ${person.name}`}
                        onClick={(event) =>
                          show({ what: 'remove', id: person.id }, event.currentTarget)
                        }
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="household-add">
              <button
                type="button"
                className={people?.length === 0 ? 'button button-primary' : 'button'}
                onClick={(event) => show({ what: 'add' }, event.currentTarget)}
              >
                Add someone
              </button>
            </div>
          </section>
        </Region>
      )}
      <Sheet
        open={title !== null}
        title={title ?? ''}
        onClose={() => setOpen(null)}
        opener={() => opener.current}
      >
        {open?.what === 'add' && <PersonForm person={null} {...forms} />}
        {open?.what === 'change' && chosen !== null && <PersonForm person={chosen} {...forms} />}
        {open?.what === 'remove' && chosen !== null && (
          <RemoveForm person={chosen} people={people ?? []} {...forms} />
        )}
      </Sheet>
    </div>
  )
}
