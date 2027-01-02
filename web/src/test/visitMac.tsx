// A visit page with a small Mac behind it, for tests in which more than one answer is given. The
// Mac keeps what it is sent as visits/note.py does, somebody else can answer there too, and the
// connection can go: before an answer is written down, or after it, when its reply is lost.
import { act, fireEvent, render, screen, within } from '@testing-library/react'

import type { VisitAnswerOut, VisitLineOut, VisitOut } from '../api/types.ts'
import { sameStrength } from '../visits/strength.ts'
import { line, printed, said, visit } from '../visits/testData.ts'
import { VisitPage } from '../visits/VisitPage.tsx'
import { stubApi } from './api.ts'

type Body = {
  choice: VisitAnswerOut['choice'] | null
  text?: string
  dose?: string
  shown?: string | null
  once?: string
}

const plain = (choice: 'typed' | 'stopped' | 'ask') => ({ choice, name: null, dose: null })

/** A row of Telma, with what the paper and the recording say of it. */
export const telma = (
  key: string,
  paper: string | null,
  heard: string[] | null,
  answer: VisitAnswerOut | null = null,
): VisitLineOut =>
  line({
    ...{ key, answer, needs: true },
    paper: paper === null ? null : printed({ dose: paper }),
    heard: heard === null ? null : said({ doses: heard }),
    choices: [plain('stopped'), plain('typed'), plain('ask')],
  })

/** A medicine that was added by hand: by a form with this code, or by somebody else's. */
export const byHand = (
  key: string,
  answer: VisitAnswerOut,
  once: string | null = null,
): VisitLineOut =>
  line({
    ...{ key, part: 'added', state: null, heard: null, paper: null, needs: false, once, answer },
    choices: [plain('typed'), plain('stopped')],
  })

const sorry = { status: 502, body: { detail: 'No answer from the Mac.' } }
const meanwhile = { status: 409, body: { detail: 'This line was answered meanwhile.' } }
const isSame = (a: VisitAnswerOut | null, b: VisitAnswerOut | null): boolean =>
  a?.choice === b?.choice && a?.text === b?.text && a?.dose === b?.dose

/** The one strength of a row for this name, as the Mac finds it for a stop that says none. */
function ownStrength({ answer, paper, heard }: VisitLineOut, name: string | null): string | null {
  const own = heard?.name ?? paper?.name ?? null
  const isGiven = answer !== null && ['typed', 'stopped'].includes(answer.choice)
  if (isGiven && answer.dose !== null && (answer.text ?? own) === (name ?? own)) return answer.dose
  const known = [
    ...(paper?.dose != null && (name === null || paper.name === name) ? [paper.dose] : []),
    ...(heard !== null && (name === null || heard.name === name) ? heard.doses : []),
  ]
  return known.every((dose) => sameStrength(dose, known[0]!)) ? (known[0] ?? null) : null
}

/** What the lines say, the strengths without their unit: "T 40, S 80" for one taken, one stopped. */
const inShort = (lines: VisitLineOut[]): string =>
  lines
    .map(({ answer, paper, heard }) => {
      const name = answer?.text ?? paper?.name ?? heard?.name
      const way = { stopped: 'S', ask: '?', typed: 'T', paper: 'T', heard: 'T' }[
        (answer?.choice ?? 'none') as string
      ]
      const words = [way ?? 'open', name === 'Telma' ? '' : name, answer?.dose?.replace(' mg', '')]
      return words.filter(Boolean).join(' ')
    })
    .join(', ')

export const pause = () => act(() => new Promise((done) => setTimeout(done, 20)))

export async function openVisit(first: VisitLineOut[]) {
  let made = 0
  let isAway = false
  let isLost = false
  const left = (lines: VisitLineOut[]) => lines.filter((l) => l.needs && l.answer === null).length
  let now: VisitOut = visit({ lines: first, left: left(first) })
  const put = (lines: VisitLineOut[], more: Partial<VisitOut> = {}): void => {
    now = { ...now, ...more, lines, left: left(lines), seen: `s${(made += 1)}` }
  }
  const write = (key: string | null, body: Body) => {
    const { choice, text = null, once } = body
    const mark = `m${(made += 1)}`
    const given = choice === null ? null : { choice, text, dose: body.dose ?? null, mark }
    if (key === null) {
      const there = now.lines.find((l) => once !== undefined && l.once === once)
      if (there !== undefined) return isSame(there.answer, given) ? { body: now } : meanwhile
      const at = now.lines.filter((l) => l.part === 'medicine' || l.part === 'added').length
      put(now.lines.toSpliced(at, 0, byHand(`new${made}`, given!, once ?? null)))
      return { body: now }
    }
    const row = now.lines.find((l) => l.key === key)
    if (row === undefined) return { status: 404, body: { detail: 'That line is gone.' } }
    if (given?.choice === 'stopped' && row.part === 'medicine')
      given.dose ??= ownStrength(row, text)
    if (body.shown !== undefined && body.shown !== (row.answer?.mark ?? null))
      return isSame(row.answer, given) ? { body: now } : meanwhile
    const isOut = given === null && row.part === 'added'
    put(now.lines.flatMap((l) => (l !== row ? [l] : isOut ? [] : [{ ...l, answer: given }])))
    return { body: now }
  }
  const confirm = (): VisitOut => {
    const settled = now.lines.map((l, order) => ({
      ...{ order, part: l.part, choice: l.answer!.choice, name: l.answer!.text },
      ...{ dose: l.answer!.dose, heard: l.heard, paper: l.paper, about: l.about, words: l.words },
      ...{ day: null, timing: null, duration: null, by_person: true, clips: [], why: [] },
    })) as VisitOut['settled']
    put([], { state: 'confirmed', settled })
    return now
  }
  const api = stubApi((call) => {
    if (call.method === 'GET') return isAway || isLost ? sorry : { body: now }
    if (isAway) return sorry
    if (call.path.endsWith('/confirm')) return { body: confirm() }
    const key = /\/lines\/(.+)$/.exec(call.path)?.[1] ?? null
    const reply = write(key, call.body as Body)
    return isLost ? sorry : reply
  })
  render(<VisitPage id="doc-visit" />)
  await screen.findByRole('button', { name: 'Save the note' })

  const rowOf = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`)!
  const addRow = () => document.querySelector<HTMLElement>('.visit-add')!
  const click = async (button: HTMLElement): Promise<void> => {
    button.focus()
    fireEvent.click(button)
    await pause()
  }
  const fieldsOf = (row: HTMLElement) => [
    ...row.querySelectorAll<HTMLInputElement>('.visit-form input'),
  ]
  return {
    api,
    /** What the Mac has. */
    note: () => inShort(now.lines),
    lines: () => now.lines,
    settled: () => now.settled,
    set: (lines: VisitLineOut[], more?: Partial<VisitOut>) => put(lines, more),
    /** Somebody else gives an answer, and this page does not hear of it. */
    theirs: (key: string | null, choice: Body['choice'], text?: string, dose?: string) =>
      void write(key, { choice, ...(text && { text }), ...(dose && { dose }) }),
    /** Somebody else saves the note. */
    confirm,
    /** For as long as `during` takes, answers are written down and no reply comes. */
    async lost(during: () => Promise<void>) {
      isLost = true
      await during()
      isLost = false
    },
    async away(during: () => Promise<void>) {
      isAway = true
      await during()
      isAway = false
    },
    async read() {
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
      await pause()
    },
    rowOf,
    /** The row that is open, by its key. */
    openKey: () =>
      document.querySelector('.visit-row details[open]')?.closest<HTMLElement>('[data-key]')
        ?.dataset['key'],
    fields: (key: string) => fieldsOf(rowOf(key)).map((input) => input.value),
    async toggle(key: string) {
      await click(rowOf(key).querySelector('summary')!)
    },
    /** A button of a row. */
    async tap(key: string, name: string) {
      await click(within(rowOf(key)).getByRole('button', { name }))
    },
    /** What is typed in the open form of a row, in one step. */
    fill(key: string, name: string | null, dose: string | null) {
      const [nameField, doseField] = fieldsOf(rowOf(key))
      if (name !== null) fireEvent.change(nameField!, { target: { value: name } })
      if (dose !== null) fireEvent.change(doseField!, { target: { value: dose } })
    },
    /** What is typed in the form for a new medicine, in one step. */
    async type(name: string, dose: string) {
      if (fieldsOf(addRow()).length === 0)
        await click(within(addRow()).getByRole('button', { name: 'Add a medicine' }))
      const [nameField, doseField] = fieldsOf(addRow())
      fireEvent.change(nameField!, { target: { value: name } })
      fireEvent.change(doseField!, { target: { value: dose } })
    },
    async add(tap: 'Taking it' | 'Stopped') {
      await click(within(addRow()).getByRole('button', { name: tap }))
    },
    typed: () => fieldsOf(addRow()).map((input) => input.value),
    waits: () => document.querySelector('.visit-waits')?.textContent ?? '',
    /** A button beside Save. */
    async beside(name: string, at = 0) {
      const of = within(document.querySelector<HTMLElement>('.visit-waits')!)
      await click(of.getAllByRole('button', { name })[at]!)
    },
    async save() {
      await click(screen.getByRole('button', { name: 'Save the note' }))
    },
  }
}
