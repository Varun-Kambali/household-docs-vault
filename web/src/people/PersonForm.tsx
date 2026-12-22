// The two forms of the Household screen, each in a sheet: someone's name with the other names
// printed on their papers (to add or to change them), and taking someone out. A person who still
// has papers is taken out in two steps: the papers go to someone else, and then the person goes.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'

import type { PersonOut } from '../api/types.ts'
import { HOUSEHOLD_LOGIN, PasswordBox } from '../common/PasswordBox.tsx'
import { HOME_ID } from '../common/personColour.ts'
import { StatusIcon } from '../common/StatusIcon.tsx'
import { papersOf } from './words.ts'
import { usePeopleEdit, type PeopleEdit } from './usePeopleEdit.ts'

type Done = {
  /** The change was made: what to say about it on the page. */
  onDone: (words: string) => void
  /** A refusal that came after the sheet was closed. */
  onLate: (words: string) => void
}

const tidy = (text: string): string => text.trim().split(/\s+/).join(' ')

export function PersonForm({ person, onDone, onLate }: { person: PersonOut | null } & Done) {
  const edit = usePeopleEdit(onLate)
  const [name, setName] = useState(person?.name ?? '')
  const [others, setOthers] = useState((person?.aliases ?? []).join('\n'))
  const [password, setPassword] = useState('')
  const id = useId()
  const wrong = edit.problem?.field ?? null
  const papers = person?.papers ?? 0
  const moves = person !== null && papers > 0 && tidy(name) !== '' && tidy(name) !== person.name

  async function submit(): Promise<void> {
    const body = {
      name: tidy(name),
      aliases: others
        .split('\n')
        .map(tidy)
        .filter((line) => line !== ''),
      password,
    }
    const made =
      person === null
        ? await edit.send('POST', '/v1/people', body)
        : await edit.send('PATCH', `/v1/people/${encodeURIComponent(person.id)}`, body)
    if (made) onDone(person === null ? `${body.name} was added.` : `${body.name} was saved.`)
  }

  return (
    <EditForm
      edit={edit}
      password={password}
      onPassword={setPassword}
      onSubmit={submit}
      label={person === null ? 'Add' : 'Save'}
      note={moves ? `${papersOf(papers)} will move to a folder with the new name.` : undefined}
    >
      <div className="field-row">
        <label htmlFor={`${id}-name`}>Name</label>
        <input
          id={`${id}-name`}
          className="prompt"
          type="text"
          name="name"
          autoComplete="off"
          autoCapitalize="words"
          spellCheck={false}
          required
          aria-invalid={wrong === 'name'}
          aria-describedby={wrong === 'name' ? `${id}-problem` : undefined}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="field-row">
        <label htmlFor={`${id}-others`}>Other names printed on their papers</label>
        <textarea
          id={`${id}-others`}
          className="prompt household-others"
          name="aliases"
          rows={3}
          autoComplete="off"
          autoCapitalize="words"
          spellCheck={false}
          aria-invalid={wrong === 'aliases'}
          aria-describedby={`${id}-hint`}
          value={others}
          onChange={(event) => setOthers(event.target.value)}
        />
        <p className="hint" id={`${id}-hint`}>
          One on each line: a maiden name, initials, or the way a bank spells it. A paper with any
          of these is filed under this person.
        </p>
      </div>
    </EditForm>
  )
}

export function RemoveForm({
  person,
  people,
  onDone,
  onLate,
}: { person: PersonOut; people: readonly PersonOut[] } & Done) {
  const edit = usePeopleEdit(onLate)
  const [to, setTo] = useState('')
  const [password, setPassword] = useState('')
  // Papers were seen on their way after they were sent from this sheet, so any that are left once
  // nothing moves could not go.
  const [sent, setSent] = useState<'no' | 'asked' | 'going'>('no')
  if (sent === 'asked' && person.moving > 0) setSent('going')
  const status = useRef<HTMLOutputElement>(null)
  const id = useId()
  const path = `/v1/people/${encodeURIComponent(person.id)}`
  const { papers, moving } = person

  async function move(): Promise<void> {
    if (!(await edit.send('POST', `${path}/move-papers`, { to, password }))) return
    setPassword('')
    setSent('asked')
    status.current?.focus()
  }

  async function remove(): Promise<void> {
    if (await edit.send('DELETE', path, { password })) onDone(`${person.name} was removed.`)
  }

  const stage = moving > 0 ? 'moving' : papers > 0 ? 'papers' : 'empty'
  return (
    <>
      <output className="household-stage" ref={status} tabIndex={-1}>
        {stage === 'moving' && (
          <>{papersOf(moving)} still to move. You can close this and come back when they have.</>
        )}
        {stage === 'papers' &&
          (sent === 'going'
            ? `${papersOf(papers)} could not be moved. Activity in the Inbox says why.`
            : `${papersOf(papers)} ${papers === 1 ? 'is' : 'are'} in their folder. Give ${papers === 1 ? 'it' : 'them'} to someone else first.`)}
        {stage === 'empty' &&
          `No paper is ${person.name}'s. New papers with this name on them will be asked about.`}
      </output>
      {stage === 'papers' && (
        <EditForm
          edit={edit}
          password={password}
          onPassword={setPassword}
          onSubmit={move}
          label={`Move ${papersOf(papers)}`}
        >
          <div className="field-row">
            <label htmlFor={`${id}-to`}>Move all to</label>
            <select
              id={`${id}-to`}
              className="sentence-select"
              required
              value={to}
              onChange={(event) => setTo(event.target.value)}
            >
              <option value="">Choose who gets them</option>
              {people
                .filter((other) => other.id !== person.id)
                .map((other) => (
                  <option key={other.id} value={other.id}>
                    {other.name}
                  </option>
                ))}
              <option value={HOME_ID}>Home, the whole household</option>
            </select>
          </div>
        </EditForm>
      )}
      {stage === 'empty' && (
        <EditForm
          edit={edit}
          password={password}
          onPassword={setPassword}
          onSubmit={remove}
          label="Remove"
          danger
        />
      )}
    </>
  )
}

// What every change has: its own fields, the household password, what went wrong, one button.
function EditForm({
  edit,
  password,
  onPassword,
  onSubmit,
  label,
  note,
  danger = false,
  children,
}: {
  edit: PeopleEdit
  password: string
  onPassword: (password: string) => void
  onSubmit: () => Promise<void>
  label: string
  note?: string
  danger?: boolean
  children?: ReactNode
}) {
  const { busy, waiting, problem, needsPassword } = edit
  const form = useRef<HTMLFormElement>(null)
  const problemId = useId()

  // A refusal takes the focus to the box it is about.
  useEffect(() => {
    const field = problem?.field ?? null
    if (field !== null) form.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus()
  }, [problem])

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!busy && !waiting) void onSubmit()
  }

  return (
    <form className="household-form" ref={form} onSubmit={submit}>
      {children}
      {/* Always in the form, so a screen reader hears it when it fills in. */}
      <output className="household-note">{note}</output>
      {needsPassword && (
        <PasswordBox
          label="Household password"
          login={HOUSEHOLD_LOGIN}
          value={password}
          onChange={onPassword}
          invalid={problem?.field === 'password' && !waiting}
          describedBy={problem?.field === 'password' ? problemId : undefined}
        />
      )}
      <div id={problemId} role="alert" className="household-problem">
        {problem !== null && (
          <>
            <StatusIcon name="circle-x" />
            {problem.words}
          </>
        )}
      </div>
      <button
        type="submit"
        className={danger ? 'button button-danger' : 'button button-primary'}
        disabled={waiting}
        aria-disabled={busy || undefined}
      >
        {label}
      </button>
    </form>
  )
}
