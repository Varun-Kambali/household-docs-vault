// The made-up visits of the check screen, and a stand-in for the Mac's answers to them. The visits
// are what the server itself answers (scripts/visit_fixtures.py writes fixtures/visits.json). What
// a browser answered is kept per browser (a cookie), so that it is still there after a reload and
// two tests at once never see each other's. The Visits list is empty unless the browser carries the
// cookie `visits`, so no other screen's test sees these.
import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'

import type { VisitLineOut, VisitOut } from '../src/api/types.ts'

type Choice = VisitLineOut['choices'][number]

const SERVED = JSON.parse(
  readFileSync(new URL('../fixtures/visits.json', import.meta.url), 'utf8'),
) as Record<string, VisitOut>

/** The ones the Inbox and Home list; `doc-visit-odd` is opened by its address. */
export const FIXTURE_VISITS = ['doc-visit', 'doc-visit-plain', 'doc-visit-failed'].map(
  (id) => SERVED[id]!,
)

function line(key: string, given: Partial<VisitLineOut>): VisitLineOut {
  return {
    key,
    part: 'medicine',
    words: null,
    about: null,
    day: null,
    state: null,
    why: [],
    other_names: [],
    heard: null,
    paper: null,
    clips: [],
    choices: [],
    needs: true,
    beside: null,
    answer: null,
    before: null,
    once: null,
    ...given,
  }
}
const offer = (choice: Choice['choice']): Choice => ({ choice, name: null, dose: null })

type Given = NonNullable<VisitLineOut['answer']>
type State = {
  answers: Map<string, Given>
  added: Map<string, Given>
  codes: Map<string, string> // of a form for a new medicine, with the line it added
  prescription?: { doc_id: string | null; none_of_these: boolean }
  day?: string
  confirmed?: boolean
  heard?: boolean
}
const runs = new Map<string, State>()

const same = (a: Given | null | undefined, b: Given): boolean =>
  a?.choice === b.choice && a.text === b.text && a.dose === b.dose

/** As the Mac: a stop has the strength of its row, where the row has one. */
function oneStrength({ heard, paper }: VisitLineOut, name: string | null): string | null {
  const isIt = (n: string | null | undefined): boolean => name === null || n === name
  const known = [
    ...(paper?.dose != null && isIt(paper.name) ? [paper.dose] : []),
    ...(isIt(heard?.name) ? (heard?.doses ?? []) : []),
  ]
  const alike = known.every((d) => Number.parseFloat(d) === Number.parseFloat(known[0]!))
  return alike ? (known[0] ?? null) : null
}

/** As the Mac: before that, the one a person gave for the same medicine on the row. */
function saidStrength({ answer, heard, paper }: VisitLineOut, name: string | null): string | null {
  if (answer === null || !['typed', 'stopped'].includes(answer.choice)) return null
  const own = heard?.name ?? paper?.name ?? null
  return (answer.text ?? own) === (name ?? own) ? answer.dose : null
}

const cookie = (request: IncomingMessage, name: string): string | null =>
  new RegExp(`(?:^|;\\s*)${name}=([\\w-]+)`).exec(request.headers.cookie ?? '')?.[1] ?? null

/** The rows that say they are another one, where that one says so too or is no medicine. The
 * made-up visits have one pair of such rows at most. */
function nowhereOf(lines: VisitLineOut[]): string[] {
  const says = (choice: string) => (l: VisitLineOut) => l.answer?.choice === choice
  const rows = lines.filter((l) => l.other_names.length > 0)
  return rows
    .filter((row) => {
      const others = rows.filter((l) => l !== row)
      const isNone = others.some(says('mentioned')) || others.every(says('not_medicine'))
      return says('mentioned')(row) && isNone
    })
    .map((l) => l.key)
}

function shown(base: VisitOut, state: State): VisitOut {
  const lines = base.lines.map((l) => ({ ...l, answer: state.answers.get(l.key) ?? l.answer }))
  const choices = [offer('typed'), offer('stopped')]
  const added = [...state.added].map(([key, answer]) => {
    const once = [...state.codes].find(([, of]) => of === key)?.[0] ?? null
    return line(key, { part: 'added', needs: false, answer, choices, once })
  })
  const at = lines.filter((l) => l.part === 'medicine').length
  lines.splice(at, 0, ...added)
  const out: VisitOut = {
    ...base,
    lines,
    left: lines.filter((l) => l.needs && l.answer === null).length,
    nowhere: nowhereOf(lines),
  }
  if (state.prescription !== undefined) {
    out.no_prescription = state.prescription.none_of_these
    out.others = base.prescription === null ? [] : [base.prescription]
    if (state.prescription.none_of_these) out.prescription = null
    else if (state.prescription.doc_id !== null) {
      out.prescription = base.prescription
      out.others = []
    }
  }
  if (state.day !== undefined) Object.assign(out, { day: state.day, day_known: true })
  if (state.heard)
    Object.assign(out, { state: 'waiting', lines: [], left: 0, nowhere: [], gaps: [] })
  out.seen = createHash('sha256').update(JSON.stringify(out)).digest('hex')
  if (state.confirmed) {
    out.settled = lines.flatMap((l) =>
      l.answer === null && l.state !== 'only_paper'
        ? []
        : [
            {
              part: l.part,
              choice: l.answer?.choice ?? ('not_heard' as const),
              name: l.answer?.text ?? l.paper?.name ?? l.heard?.name ?? null,
              dose: l.answer === null ? (l.paper?.dose ?? null) : l.answer.dose,
              about: l.about,
              words: l.words,
              why: l.why,
              day: l.day,
              timing: l.paper?.timing ?? null,
              duration: l.paper?.duration ?? null,
              heard: l.heard,
              paper: l.paper,
              by_person: state.answers.has(l.key),
              order: null,
              clips: l.clips,
            },
          ],
    )
    Object.assign(out, {
      state: 'confirmed',
      lines: [],
      left: 0,
      confirmed_by: 'Asha',
      confirmed_at: '2026-11-23T10:00:00+05:30',
    })
  }
  return out
}

type Body = {
  choice?: Given['choice'] | null
  text?: string
  dose?: string
  shown?: string | null
  at?: number[]
  once?: string
  day?: string
  seen?: string
  doc_id?: string | null
  none_of_these?: boolean
}

/** Answers a /v1/visits request; false when the path is not one of them. */
export async function answerVisits(
  pathname: string,
  request: IncomingMessage,
  response: ServerResponse,
  readBody: (request: IncomingMessage) => Promise<unknown>,
): Promise<boolean> {
  const found = /^\/v1\/visits(?:\/([\w-]+)(?:\/([\w-]+)(?:\/([\w-]+))?)?)?$/.exec(pathname)
  if (found === null) return false
  const [, id, what, key] = found
  const run = cookie(request, 'vrun') ?? randomUUID()
  const send = (status: number, body: unknown): boolean => {
    response.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Set-Cookie': `vrun=${run}; Path=/`,
    })
    response.end(JSON.stringify(body))
    return true
  }
  const stateOf = (visitId: string): State => {
    const tag = `${run} ${visitId}`
    let state = runs.get(tag)
    if (state === undefined) {
      state = { answers: new Map(), added: new Map(), codes: new Map() }
      runs.set(tag, state)
    }
    return state
  }
  if (id === undefined) {
    if (cookie(request, 'visits') === null) return send(200, [])
    return send(
      200,
      FIXTURE_VISITS.map((v) => shown(v, stateOf(v.id)))
        .filter((v) => v.state !== 'confirmed')
        .map((v) => ({
          id: v.id,
          person: v.person,
          person_name: v.person_name,
          day: v.day,
          state: v.state,
          trouble: v.trouble,
          locked: null,
        })),
    )
  }
  const base = SERVED[id]
  if (base === undefined) return send(404, { detail: 'That recording is not in the vault.' })
  const state = stateOf(id)
  if (request.method === 'GET') return send(200, shown(base, state))
  const body = (await readBody(request)) as Body
  if (what === 'lines') {
    // As the Mac: a stop on a row with two names has to say which.
    const row = base.lines.find((l) => l.key === key)
    const [a, b] = [row?.heard?.name, row?.paper?.name]
    if (body.choice === 'stopped' && body.text === undefined && a != null && b != null && a !== b)
      return send(422, { detail: 'Say which medicine was stopped.' })
    const refused = { detail: 'This line was answered meanwhile.' }
    if (key === undefined) {
      const given = {
        choice: body.choice!,
        text: body.text!,
        dose: body.dose ?? null,
        mark: randomUUID(),
      }
      // As the Mac: one form adds one medicine, however often it is sent.
      const first = state.added.get(state.codes.get(body.once ?? '') ?? '')
      if (first === undefined) {
        const added = `added${randomUUID()}`
        state.added.set(added, given)
        if (body.once !== undefined) state.codes.set(body.once, added)
      } else if (!same(first, given)) return send(409, refused)
      return send(200, shown(base, state))
    }
    // As the Mac: an answer over one that was not on the page is not taken, the same one again is.
    const now = shown(base, state).lines.find((l) => l.key === key)
    const late =
      body.shown !== undefined && body.shown !== ((now?.before ?? now?.answer)?.mark ?? null)
    if (body.choice == null) {
      if (late && now?.answer) return send(409, refused)
      state.answers.delete(key)
      state.added.delete(key)
    } else {
      const offered = base.lines
        .find((l) => l.key === key)
        ?.choices.find(
          (c) =>
            c.choice === body.choice &&
            (body.dose === undefined || c.dose === body.dose || body.choice === 'typed'),
        )
      const given = {
        choice: body.choice,
        text: body.text ?? offered?.name ?? null,
        dose:
          body.dose ??
          (body.choice === 'stopped' && now !== undefined
            ? (saidStrength(now, body.text ?? null) ?? oneStrength(now, body.text ?? null))
            : (offered?.dose ?? null)),
        mark: randomUUID(),
      }
      if (late && !same(now?.answer, given)) return send(409, refused)
      // As the Mac: the last question is answered for the lines that were in sight.
      if (now?.part === 'last') {
        if (body.at === undefined) return send(422, { detail: 'Say which lines were in sight.' })
        if (now.clips.some((c) => !body.at!.includes(c.number)))
          return send(409, { detail: 'More lines came up meanwhile.' })
      }
      if (late) return send(200, shown(base, state))
      if (state.added.has(key)) state.added.set(key, given)
      else state.answers.set(key, given)
    }
  } else if (what === 'prescription') {
    state.prescription = { doc_id: body.doc_id ?? null, none_of_these: body.none_of_these === true }
  } else if (what === 'day') state.day = body.day
  else if (what === 'hear-again') state.heard = true
  else if (what === 'confirm') {
    const now = shown(base, state)
    if (body.seen !== now.seen)
      return send(409, {
        detail: 'Something changed since you looked. Look once more, then save the note.',
      })
    if (now.nowhere.length > 0)
      return send(409, {
        detail: 'A medicine may be missing from the note. Look at its row once more.',
      })
    state.confirmed = true
  }
  return send(200, shown(base, state))
}
