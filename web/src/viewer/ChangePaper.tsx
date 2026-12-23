// The way to put right a paper that was filed as the wrong kind or under the wrong person: a
// button in the viewer and the sheet it opens. Another person moves it at once. Another kind means
// the Mac reads the paper again for that kind's details, which are shown here before anything
// moves; what the paper does not show is asked for. Until "Move it", the paper stays filed as it is.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { ApiError } from '../api/client.ts'
import type { DocumentOut, RetypeOut } from '../api/types.ts'
import { AREAS } from '../app/areas.ts'
import { fieldLabel } from '../common/fieldLabels.ts'
import { formatField } from '../common/format.ts'
import { isMasked, typeLabel, isRecording } from '../common/labels.ts'
import { Masked } from '../common/Masked.tsx'
import { HOME_ID } from '../common/personColour.ts'
import { Sheet } from '../common/Sheet.tsx'
import { areaOf, TYPES_BY_AREA } from '../common/typeAreas.ts'
import { usePeopleList } from '../common/usePeopleList.ts'
import { useRetype, type Retype } from './useRetype.ts'

// A bank card is added from its photo, and a visit recording is not a paper.
const NOT_CHOSEN = ['card_front', 'visit_recording']
const KINDS = AREAS.map((area) => ({
  label: area.label,
  types: (TYPES_BY_AREA[area.id] ?? []).filter((type) => !NOT_CHOSEN.includes(type)),
})).filter((group) => group.types.length > 0)

function areaLabel(docType: string): string {
  return AREAS.find((area) => area.id === areaOf(docType))?.label ?? ''
}

function isEmpty(value: unknown): boolean {
  return value === null || value === '' || (Array.isArray(value) && value.length === 0)
}

export function ChangePaper({
  doc,
  onMoved,
}: {
  doc: DocumentOut
  onMoved: (words: string) => void
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const retype = useRetype(doc.id, doc.changing_to != null, () => onMoved(''))
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="button change-trigger"
        onClick={() => setOpen(true)}
      >
        {retype.waiting
          ? 'Finish the change'
          : isRecording(doc.doc_type)
            ? 'Change person'
            : 'Change kind or person'}
      </button>
      <Sheet
        open={open}
        title={isRecording(doc.doc_type) ? 'Change person' : 'Change this paper'}
        onClose={() => setOpen(false)}
        opener={() => trigger.current}
      >
        <ChangeForm
          doc={doc}
          retype={retype}
          onClose={() => setOpen(false)}
          onMoved={(words) => {
            setOpen(false)
            onMoved(words)
          }}
        />
      </Sheet>
    </>
  )
}

function ChangeForm({
  doc,
  retype,
  onClose,
  onMoved,
}: {
  doc: DocumentOut
  retype: Retype
  onClose: () => void
  onMoved: (words: string) => void
}) {
  const { people, error: noPeople, reload } = usePeopleList()
  const { proposal } = retype
  // Null until the person chooses: then the kind follows the change that waits, and the person
  // follows what the paper says.
  const [kind, setKind] = useState<string | null>(null)
  const [owner, setOwner] = useState<string | null>(null)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'reading' | 'moving' | 'dropping' | null>(null)
  const [problem, setProblem] = useState<{ words: string; field: string | null } | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const status = useRef<HTMLDivElement>(null)
  // The sheet can be closed while an answer is on its way; what it says is then said outside.
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
    }
  }, [])
  const id = useId()

  const isCard = doc.doc_type === 'card_front'
  const sound = isRecording(doc.doc_type)
  const toKind = kind ?? proposal?.doc_type ?? doc.doc_type
  const changing = toKind !== doc.doc_type
  const now = changing && proposal?.doc_type === toKind ? proposal : null
  const ready = now?.state === 'ready'
  const locked = now?.state === 'locked'
  const toOwner = owner ?? (ready ? now.owner : null) ?? doc.owner
  const missing = ready ? now.needs.filter((name) => (typed[name] ?? '').trim() === '') : []
  const canMove = changing ? ready && missing.length === 0 : toOwner !== doc.owner
  const loading = retype.waiting && proposal === null && kind === null
  const name =
    toOwner === HOME_ID ? 'Home' : (people?.find((person) => person.id === toOwner)?.name ?? '')
  const place = `${name}, ${areaLabel(toKind)}`
  // The new reading put someone else in the box ("Invoice" is a paper of the whole household): the
  // person did not touch it, so it says so.
  const ownerNow = people?.find((person) => person.id === doc.owner)?.name
  const ownerMoved = ready && owner === null && toOwner !== doc.owner
  const why = changing
    ? `Fill in the ${fieldLabel(missing[0] ?? '').toLowerCase()} first.`
    : sound
      ? 'Choose another person.'
      : 'Choose another kind or another person.'

  // The sheet opened before the names were here, so its focus went to Close. The form's first
  // choice takes it over, unless the person has moved on.
  const shown = people !== null && !loading
  useEffect(() => {
    const at = document.activeElement
    if (shown && (at === null || at === document.body || at.matches('.sheet-close')))
      form.current?.querySelector('select')?.focus()
  }, [shown])

  // The paper turned out to be locked after "Read it again": its password is what is needed next.
  useEffect(() => {
    if (locked && document.activeElement === status.current)
      form.current?.querySelector<HTMLElement>('[name="password"]')?.focus()
  }, [locked])

  // A refused value takes the focus to its box, once the box can have it again.
  const wrong = problem?.field ?? null
  useEffect(() => {
    const field = problem?.field ?? null
    if (field !== null) form.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus()
  }, [problem])

  // `at` is the box a refusal is about when the server names none.
  async function run(
    what: 'reading' | 'moving' | 'dropping',
    step: () => Promise<void>,
    at?: string,
  ) {
    if (busy !== null) return
    setBusy(what)
    setProblem(null)
    try {
      await step()
    } catch (reason) {
      const words = (reason as Error).message
      const field = reason instanceof ApiError ? reason.body['field'] : undefined
      if (closed.current) onMoved(words)
      else setProblem({ words, field: typeof field === 'string' ? field : (at ?? null) })
    } finally {
      setBusy(null)
    }
  }

  function read(): Promise<void> {
    const secret = password
    setPassword('')
    return run(
      'reading',
      async () => {
        await retype.ask(toKind, secret === '' ? undefined : secret)
        status.current?.focus()
      },
      locked ? 'password' : undefined,
    )
  }

  function move(): Promise<void> {
    const fields = Object.fromEntries(
      (now?.needs ?? []).map((field) => [field, (typed[field] ?? '').trim()]),
    )
    return run('moving', async () => {
      await retype.move(toKind, toOwner, fields)
      onMoved(`Moved to ${place}.`)
    })
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (canMove) void move()
    else if (changing && !ready && now?.state !== 'reading') void read()
  }

  if (noPeople !== null)
    return (
      <div className="change-paper">
        <p className="region-error" role="alert">
          {noPeople}
        </p>
        <button type="button" className="button" onClick={reload}>
          Try again
        </button>
      </div>
    )
  if (people === null || loading)
    return <output className="hint change-paper change-wait">{retype.error ?? 'One moment'}</output>

  return (
    <form className="change-paper" ref={form} onSubmit={submit}>
      {sound ? null : isCard ? (
        <p className="hint">
          This is a bank card, so its kind stays. Its number is in the secrets file, not in the
          paper.
        </p>
      ) : (
        <div className="field-row">
          <label htmlFor={`${id}-kind`}>Kind of paper</label>
          <select
            id={`${id}-kind`}
            className="sentence-select"
            value={toKind}
            onChange={(event) => {
              setKind(event.target.value)
              setTyped({})
              setProblem(null)
            }}
          >
            {KINDS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.types.map((type) => (
                  <option key={type} value={type}>
                    {typeLabel(type)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}
      <div className="field-row">
        <label htmlFor={`${id}-owner`}>{sound ? 'Whose visit?' : 'Whose is it?'}</label>
        <select
          id={`${id}-owner`}
          className="sentence-select"
          value={toOwner}
          aria-describedby={ownerMoved ? `${id}-owner-hint` : undefined}
          onChange={(event) => {
            setOwner(event.target.value)
            setProblem(null)
          }}
        >
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
          {!sound && <option value={HOME_ID}>Home (the whole household)</option>}
        </select>
        {ownerMoved && (
          <p className="hint" id={`${id}-owner-hint`}>
            {`${ownerNow === undefined ? 'This was in Home' : `This was ${ownerNow}'s`}. As this kind it goes to ${name}, unless you choose someone else.`}
          </p>
        )}
      </div>

      <div className="change-status" ref={status} tabIndex={-1}>
        <output>
          <Progress now={now} changing={changing} />
        </output>
      </div>

      {locked && (
        <div className="field-row">
          <label htmlFor={`${id}-password`}>Password of the PDF</label>
          <input
            id={`${id}-password`}
            name="password"
            className="prompt"
            type="password"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={password}
            aria-invalid={wrong === 'password' || undefined}
            aria-describedby={wrong === 'password' ? `${id}-problem` : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
      )}
      {ready && (
        <>
          <Details now={now} />
          {now.needs.map((field) => (
            <div className="field-row" key={field}>
              <label htmlFor={`${id}-${field}`}>{fieldLabel(field)}</label>
              <input
                id={`${id}-${field}`}
                name={field}
                className="prompt"
                type={now.field_kinds[field] === 'date' ? 'date' : 'text'}
                autoComplete="off"
                value={typed[field] ?? ''}
                aria-invalid={wrong === field || undefined}
                aria-describedby={wrong === field ? `${id}-problem` : undefined}
                onChange={(event) => {
                  const { value } = event.target
                  setTyped((was) => ({ ...was, [field]: value }))
                }}
              />
            </div>
          ))}
        </>
      )}
      {canMove && <p className="change-place">It goes to {place}.</p>}
      {problem !== null && (
        <p className="region-error" role="alert" id={`${id}-problem`}>
          {problem.words}
        </p>
      )}
      <div className="change-end">
        <div className="actions">
          {(!changing || ready) && (
            <button
              type="submit"
              className="button button-primary"
              disabled={!canMove}
              aria-disabled={busy !== null || undefined}
              aria-describedby={canMove ? undefined : `${id}-why`}
            >
              {busy === 'moving' ? 'Moving it' : 'Move it'}
            </button>
          )}
          {changing && !ready && now?.state !== 'reading' && (
            <button
              type="submit"
              className="button button-primary"
              disabled={locked && password === '' && busy === null}
              aria-disabled={busy !== null || undefined}
            >
              Read it again
            </button>
          )}
          {proposal !== null && (
            <button
              type="button"
              className="button"
              aria-disabled={busy !== null || undefined}
              onClick={() =>
                void run('dropping', async () => {
                  await retype.drop()
                  onClose()
                })
              }
            >
              Keep it as it is
            </button>
          )}
        </div>
        {(!changing || ready) && !canMove && (
          <p className="hint change-why" id={`${id}-why`}>
            {why}
          </p>
        )}
      </div>
    </form>
  )
}

// Where the change stands, in words. It is read out as it changes.
function Progress({ now, changing }: { now: RetypeOut | null; changing: boolean }) {
  if (!changing) return null
  if (now === null)
    return (
      <span className="hint">
        The Mac reads the paper again to find the details of this kind. It stays where it is until
        you have seen them.
      </span>
    )
  const label = typeLabel(now.doc_type)
  if (now.state === 'ready') return <span>Read as {label}. Check the details, then move it.</span>
  if (now.state === 'locked')
    return (
      <span>This PDF is locked. Its password is used once, for this reading, and not kept.</span>
    )
  if (now.state === 'failed') return <span>{now.problem}</span>
  return (
    <>
      <span>Reading it again as {label}.</span>
      {now.waiting > 0 && (
        <span>
          {now.waiting === 1
            ? '1 paper is read before this one.'
            : `${now.waiting} papers are read before this one.`}
        </span>
      )}
      {now.problem !== null && <span>{now.problem}</span>}
      <span className="hint">
        This can take a minute. You can close this and come back. Nothing moves until you say so.
      </span>
    </>
  )
}

function Details({ now }: { now: RetypeOut }) {
  const read = Object.entries(now.fields).filter(
    ([name, value]) => !isEmpty(value) && !now.needs.includes(name),
  )
  if (read.length === 0) return null
  return (
    <dl className="fields">
      {read.map(([name, value]) => (
        <div className="field" key={name}>
          <dt>{fieldLabel(name)}</dt>
          <dd className={now.field_kinds[name] === 'identifier' ? 'identifier' : undefined}>
            {isMasked(now.doc_type, name) ? (
              <Masked
                value={formatField(undefined, value)}
                label={fieldLabel(name).toLowerCase()}
              />
            ) : (
              formatField(now.field_kinds[name], value)
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}
