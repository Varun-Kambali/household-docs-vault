// Three made-up visits for the check screen, written by hand, and a stand-in for the Mac's answers
// to them. What a browser answered is kept per browser (a cookie), so that it is still there after
// a reload and two tests at once never see each other's. The Visits list is empty unless the
// browser carries the cookie `visits`, so no other screen's test sees these.
import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import type { VisitLineOut, VisitOut } from '../src/api/types.ts'

type Choice = VisitLineOut['choices'][number]
type Box = [top: number, left: number, right: number]

const BOXES: Box[] = [
  [0.1789, 0.07, 0.7911],
  [0.2065, 0.07, 0.7911],
  [0.2341, 0.07, 0.7911],
  [0.2617, 0.07, 0.788],
  [0.2893, 0.07, 0.7911],
]
const place = (row: number) => {
  const [top, left, right] = BOXES[row]!
  return { page: 1, top, bottom: top + 0.012, left, right }
}
const printed = (row: number, name: string, dose: string, timing: string, days = '30 days') => ({
  name,
  dose,
  timing,
  duration: days,
  place: place(row),
})
const said = (
  name: string,
  dose: string | null,
  change: 'new' | 'stopped' | 'continued' | 'mentioned' = 'new',
  timing: string | null = null,
) => ({ name, doses: dose === null ? [] : [dose], timing, duration: null, change })
const clip = (number: number, words: string, heard = true) => ({
  number,
  start: number * 4,
  end: number * 4 + 3,
  words,
  heard,
})
const offer = (
  choice: Choice['choice'],
  name: string | null = null,
  dose: string | null = null,
): Choice => ({ choice, name, dose })

function line(key: string, given: Partial<VisitLineOut>): VisitLineOut {
  return {
    key,
    part: 'medicine',
    words: null,
    day: null,
    state: null,
    why: [],
    heard: null,
    paper: null,
    clips: [],
    choices: [],
    needs: true,
    beside: null,
    answer: null,
    before: null,
    ...given,
  }
}

const rest = [offer('stopped'), offer('mentioned'), offer('typed'), offer('ask')]
const picked = [offer('keep'), offer('typed'), offer('drop')]
const unsettled = [offer('nothing'), offer('stopped'), offer('typed'), offer('ask')]

function same(key: string, row: number, name: string, dose: string, timing: string): VisitLineOut {
  return line(key, {
    state: 'same',
    needs: false,
    heard: said(name, dose),
    paper: printed(row, name, dose, timing),
    clips: [clip(10 + row, `${name} ${dose} carries on as before.`)],
    choices: [offer('paper', name, dose), ...rest],
    answer: { choice: 'paper', text: name, dose },
  })
}

function visit(id: string, given: Partial<VisitOut>): VisitOut {
  return {
    id,
    person: 'p1',
    person_name: 'Ravi Kumar Rao',
    day: '2026-11-18',
    day_known: true,
    state: 'to_check',
    trouble: null,
    noisy: false,
    seen: '',
    locked: null,
    prescription: null,
    no_prescription: false,
    others: [],
    lines: [],
    settled: [],
    left: 0,
    failed: [],
    gaps: [],
    confirmed_by: null,
    confirmed_at: null,
    ...given,
  }
}

const RX = {
  id: 'doc-rx',
  description: 'Prescription from Dr Anita Iyer',
  day: '2026-11-18',
  day_printed: true,
}

/** A dose changed in the talk with its stop, and eight medicine rows. */
const DOSE = visit('doc-visit', {
  prescription: RX,
  lines: [
    line('a1', {
      state: 'close',
      why: ['change'],
      heard: said('Telma', '40', 'stopped'),
      paper: printed(0, 'Telma', '40 mg', '1-0-0'),
      clips: [clip(2, 'Stop the Telma forty from today.')],
      choices: [
        offer('stopped'),
        offer('mentioned'),
        offer('paper', 'Telma', '40 mg'),
        offer('typed'),
        offer('ask'),
      ],
    }),
    line('a2', {
      state: 'close',
      why: ['strength'],
      beside: 'a1',
      heard: said('Telma', '80', 'new', 'in the morning'),
      paper: printed(0, 'Telma', '40 mg', '1-0-0'),
      clips: [clip(3, 'No, make it eighty, in the morning.')],
      choices: [offer('paper', 'Telma', '40 mg'), offer('heard', 'Telma', '80'), ...rest],
    }),
    same('a3', 1, 'Ecosprin', '75 mg', '0-1-0'),
    line('a4', {
      state: 'close',
      why: ['change'],
      heard: said('Glycomet', '500 mg', 'stopped'),
      paper: printed(2, 'Glycomet', '500 mg', '1-0-1'),
      clips: [clip(5, 'Glycomet we can stop for now.'), clip(6, 'No sugar tablet then.', false)],
      choices: [
        offer('stopped'),
        offer('mentioned'),
        offer('paper', 'Glycomet', '500 mg'),
        offer('typed'),
        offer('ask'),
      ],
    }),
    line('a5', {
      state: 'only_paper',
      needs: false,
      paper: printed(3, 'Pan', '40 mg', '1-0-0', '15 days'),
    }),
    same('a6', 4, 'Rosuvas', '10 mg', '0-0-1'),
    line('a7', {
      state: 'only_heard',
      why: ['not_on_paper'],
      heard: said('Methylcobalamin with Alpha Lipoic Acid', '1500 mcg'),
      clips: [clip(8, 'And the methylcobalamin with alpha lipoic acid at night for the tingling.')],
      choices: [
        offer('heard', 'Methylcobalamin with Alpha Lipoic Acid', '1500 mcg'),
        ...rest.slice(0, 3),
        offer('not_medicine'),
        offer('ask'),
      ],
    }),
    line('a8', {
      state: 'only_heard',
      why: ['not_on_paper', 'doubt'],
      heard: said('Shelcal', null),
      clips: [clip(9, 'Shelcal you can carry on.', false)],
      choices: [
        offer('heard', 'Shelcal'),
        ...rest.slice(0, 3),
        offer('not_medicine'),
        offer('ask'),
      ],
    }),
    line('t1', {
      part: 'test',
      words: 'KFT and a fasting lipid profile',
      clips: [clip(20, 'Get a KFT and a fasting lipid profile before you come.')],
      choices: picked,
    }),
    line('n1', {
      part: 'next_visit',
      words: 'after six weeks',
      day: '2026-12-30',
      clips: [clip(21, 'Come back after six weeks.')],
      choices: picked,
    }),
    ...[
      'I came for my routine BP check',
      'Your BP here is 154 over 94, and your pulse is 78',
      'At home it was staying around 148 over 90',
    ].map((words, at) =>
      line(`r${at}`, {
        part: at === 0 ? 'reason' : 'finding',
        words,
        needs: false,
        clips: [clip(at, words)],
        choices: [offer('keep')],
      }),
    ),
  ],
  gaps: [
    { kind: 'nobody', start: 100, end: 112 },
    { kind: 'nothing_written', start: 130, end: 141 },
  ],
})

/** No prescription is filed for it. */
const PLAIN = visit('doc-visit-plain', {
  day: '2026-11-20',
  day_known: false,
  lines: [
    line('b1', {
      state: 'no_paper',
      why: ['no_paper'],
      heard: said('Dolo', '650', 'new', 'three times a day'),
      clips: [clip(1, 'Take Dolo six fifty three times a day.')],
      choices: [
        offer('heard', 'Dolo', '650'),
        ...rest.slice(0, 3),
        offer('not_medicine'),
        offer('ask'),
      ],
    }),
  ],
})

/** A part that failed, doubted lines and two next visits. */
const FAILED = visit('doc-visit-failed', {
  day: '2026-11-22',
  noisy: true,
  failed: ['medicines', 'tests'],
  prescription: { ...RX, day: '2026-11-22' },
  lines: [
    line('c0', { part: 'missing', choices: [offer('nothing'), offer('ask')] }),
    line('c1', {
      part: 'unplaced',
      words: 'That white one, leave it after Sunday.',
      clips: [clip(2, 'That white one, leave it after Sunday.')],
      choices: unsettled,
    }),
    line('c2', {
      part: 'doubted',
      words: 'Stop it tonight.',
      clips: [clip(3, 'Stop it tonight.', false)],
      choices: unsettled,
    }),
    line('c3', {
      part: 'doubted',
      words: 'Mm, yes.',
      needs: false,
      clips: [clip(4, 'Mm, yes.', false)],
    }),
    line('c4', {
      part: 'doubted',
      words: 'Thank you.',
      needs: false,
      clips: [clip(5, 'Thank you.', false)],
    }),
    line('d1', {
      part: 'next_visit',
      words: 'on the fourth of January',
      day: '2027-01-04',
      clips: [clip(6, 'See me on the fourth of January.')],
      choices: picked,
    }),
    line('d2', {
      part: 'next_visit',
      words: 'if it gets worse',
      clips: [clip(7, 'Or sooner if it gets worse.')],
      choices: picked,
    }),
  ],
})

export const FIXTURE_VISITS = [DOSE, PLAIN, FAILED]

type Given = { choice: Choice['choice']; text: string | null; dose: string | null }
type State = {
  answers: Map<string, Given>
  added: Map<string, Given>
  prescription?: { doc_id: string | null; none_of_these: boolean }
  day?: string
  confirmed?: boolean
  heard?: boolean
}
const runs = new Map<string, State>()

const cookie = (request: IncomingMessage, name: string): string | null =>
  new RegExp(`(?:^|;\\s*)${name}=([\\w-]+)`).exec(request.headers.cookie ?? '')?.[1] ?? null

function shown(base: VisitOut, state: State): VisitOut {
  const lines = base.lines.map((l) => ({ ...l, answer: state.answers.get(l.key) ?? l.answer }))
  const added = [...state.added].map(([key, answer]) =>
    line(key, { part: 'added', needs: false, answer, choices: [offer('typed'), offer('stopped')] }),
  )
  const at = lines.filter((l) => l.part === 'medicine').length
  lines.splice(at, 0, ...added)
  const out: VisitOut = {
    ...base,
    lines,
    left: lines.filter((l) => l.needs && l.answer === null).length,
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
  if (state.heard) Object.assign(out, { state: 'waiting', lines: [], left: 0, gaps: [] })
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
              words: l.words,
              day: l.day,
              timing: l.paper?.timing ?? null,
              duration: l.paper?.duration ?? null,
              heard: l.heard,
              paper: l.paper,
              by_person: state.answers.has(l.key),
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
      state = { answers: new Map(), added: new Map() }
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
  const base = FIXTURE_VISITS.find((v) => v.id === id)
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
    if (key === undefined) {
      state.added.set(`added${state.added.size}`, {
        choice: body.choice!,
        text: body.text!,
        dose: body.dose ?? null,
      })
    } else if (body.choice == null) {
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
        dose: body.dose ?? offered?.dose ?? null,
      }
      if (state.added.has(key)) state.added.set(key, given)
      else state.answers.set(key, given)
    }
  } else if (what === 'prescription') {
    state.prescription = { doc_id: body.doc_id ?? null, none_of_these: body.none_of_these === true }
  } else if (what === 'day') state.day = body.day
  else if (what === 'hear-again') state.heard = true
  else if (what === 'confirm') {
    if (body.seen !== shown(base, state).seen)
      return send(409, {
        detail: 'Something changed since you looked. Look once more, then save the note.',
      })
    state.confirmed = true
  }
  return send(200, shown(base, state))
}
