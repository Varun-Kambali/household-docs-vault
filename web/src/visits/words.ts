// Every sentence the check screen shows, and how a line is put into words. One place, so that the
// words are tested as a table.
import type {
  LineAnswerIn,
  VisitBeforeOut,
  VisitChoiceOut,
  VisitLineOut,
  VisitOut,
  VisitSettledOut,
} from '../api/types.ts'
import { sameStrength } from './strength.ts'

export type Choice = VisitChoiceOut['choice']
type Why = VisitLineOut['why'][number]
export type Tone = 'ask' | 'done' | 'quiet'

export const SAY = {
  back: 'Back',
  noisy: 'The room was loud, so more may be wrong or missing.',
  dayUnknown: 'Day not known. Arca used the day the recording arrived.',
  setDay: 'Set the day',
  dayField: 'Day of the visit',
  noPrescriptionFiled:
    'No prescription is filed for this visit. With one, Arca can settle the medicines that match.',
  notChecked: 'Not checked against a prescription.',
  choosePrescription: 'Choose a prescription',
  changePrescription: 'Change prescription',
  whichOne: 'Which one is from this visit?',
  noneOfThese: 'None of these',
  lookAtIt: 'Look at it',
  whichStopped: 'Which one was stopped?',
  changedNotUsed: 'You changed this but did not use it.',
  leaveOut: 'Leave it out',
  leaveIn: 'Leave it in',
  notStopped: 'Not stopped',
  tappedStopped: 'You tapped Stopped but did not say which one.',
  anotherName: 'Another name',
  lookAgain: 'Look again',
  notAllRead: 'Not all could be read',
  printedUnder: 'printed',
  heardUnder: 'heard',
  arrived: 'Arrived',
  visits: 'Visits',
  visit: 'Visit',
  settled: 'Settled',
  stopped: 'Stopped',
  askDoctor: 'Not sure, ask the doctor',
  sameInBoth: 'Same in both',
  aMedicine: 'A medicine',
  whatWasNotHeard: 'What was not heard',
  unreadMedicines: 'Medicines Arca could not read',
  checkTicket: 'Check what was heard against the prescription, then save the note.',
  couldNotReadPart: 'Arca could not read this part.',
  keepOnOne: 'Keep it on one of the rows.',
  mayBeMissing: 'Some medicines may be missing from this list.',
  medicines: 'Medicines',
  unplaced: 'Heard, but not placed',
  tests: 'Tests',
  nextVisit: 'Next visit',
  why: 'Why the visit, and what was found',
  onPrescription: 'On the prescription',
  inRecording: 'In the recording',
  openPrescription: 'Open the prescription',
  notSureSaid: 'Not sure anyone said this',
  stop: 'Stop',
  saving: 'Saving.',
  noSound: 'The recording could not be played.',
  takeBack: 'Take this answer back',
  wrongName: 'The name is wrong',
  name: 'Name',
  strength: 'Strength',
  thisOne: 'Use this',
  addMedicine: 'Add a medicine',
  addedByHand: 'Added by hand',
  bothAgree: 'The recording and the prescription say the same.',
  notSettled: 'Arca could not settle this by itself.',
  nameNotRead: 'Name could not be read',
  putNameRight: 'Put the name right on the prescription.',
  takingIt: 'Taking it',
  takeOut: 'Take it out',
  missing:
    'Arca could not read all the medicines of this visit. Play the recording and add what is missing.',
  nothingMissing: 'Nothing is missing',
  wholeRecording: 'The whole recording',
  onlyNoise: 'that may only be noise',
  ticked: 'Only the lines you tick go in the note.',
  notHeard: 'with nothing written',
  nobody: 'Nobody spoke here',
  nothingWritten: 'Nothing written here',
  save: 'Save the note',
  // The last question before that.
  beforeYouSave: 'Before you save',
  wasAnother: 'Was another medicine stopped or changed?',
  soFar: 'So far, the note says:',
  none: 'None',
  taking: 'Taking',
  toAsk: 'To ask the doctor',
  notHeardName: 'On the prescription, not heard',
  notAnswered: 'Not answered yet',
  anotherMedicine: 'Add another medicine',
  mayBeAbout: 'These lines may be about one of them.',
  nothingElse: 'Nothing else',
  nothingElseWas: 'Nothing else was stopped or changed',
  wereInSight: 'Lines that were in sight at the last question',
  // The lines that are folded.
  fewerLines: 'Show fewer lines',
  doubtMayBe: 'The doubt may come from one of these.',
  hearAgain: 'Hear it again',
  cancel: 'Cancel',
  tryAgain: 'Try again',
  noVisitHere: "Arca did not hear a doctor's visit in this recording.",
  checkVisit: 'Check the visit',
  seeChecked: 'See the checked visit',
  openVisit: 'Open the visit',
  listening: 'Arca is listening to this visit.',
  writing: 'Arca is writing down what was said.',
  waiting: 'Waiting to be heard.',
  readyToCheck: 'Ready to check',
  beingHeard: 'Being heard',
  notHeardList: 'Could not be heard',
  papersWait: 'Papers wait until this visit is heard. Two hours of sound take about nine minutes.',
} as const

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

export function longDay(iso: string, year = false): string {
  const [y = 0, m = 1, d = 1] = iso.slice(0, 10).split('-').map(Number)
  return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ''}`
}

export function leftToSettle(left: number, of: number | null): string {
  return of === null ? `${left} left` : `${left} of ${of} left to settle`
}

/** Some of them have an answer, and something on them still holds Save. */
export const toCheck = (rows: number): string => `${rows} to check`

export function firstName(name: string): string {
  return name.split(' ')[0] ?? name
}

export function visitTitle(person: string): string {
  return `${firstName(person)}'s visit`
}

export function checkedAgainst(day: string, printed: boolean): string {
  // A day that is only when the paper arrived is not called the prescription's day.
  return printed
    ? `Checked against the prescription of ${longDay(day)}.`
    : `Checked against the prescription that arrived on ${longDay(day)}.`
}

export function severalOfTheDay(count: number): string {
  const many = count === 2 ? 'two' : String(count)
  return `There are ${many} prescriptions of this day. ${SAY.whichOne}`
}

export function checkedBy(name: string | null, at: string): string {
  const when = new Date(at)
  const day = `${when.getDate()} ${MONTHS[when.getMonth()]}`
  return name === null ? `Checked on ${day}.` : `Checked by ${name} on ${day}.`
}

export function answersCleared(count: number): string {
  return `Your ${count} ${count === 1 ? 'answer' : 'answers'} will be cleared.`
}

const TROUBLE: Record<string, string> = {
  cannot_open: 'This recording cannot be opened.',
  not_made: 'The sound could not be made ready. Try again.',
  crashed: 'Listening stopped before the end. Try again.',
  too_long: 'This recording is over two hours.',
  not_set_up: 'Listening is not set up on this Mac.',
}

export function troubleWords(trouble: string | null): string {
  // A visit heard by an earlier Arca has the whole sentence in it, and is shown as it is.
  if (trouble?.includes(' ')) return trouble
  return (trouble !== null && TROUBLE[trouble]) || 'Something went wrong. Try again.'
}

/** Waiting for something that only somebody at the Mac can do. */
export function cannotListen(visit: { state: string; trouble: string | null }): boolean {
  return visit.state === 'waiting' && visit.trouble === 'not_set_up'
}

export function playWords(seconds: number): string {
  if (seconds > 90) return `Play ${Math.round(seconds / 60)} min`
  return `Play ${Math.max(1, Math.round(seconds))} s`
}

export function clockWords(seconds: number): string {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export function factOf(name: string | null, dose: string | null): string {
  return [name, dose].filter(Boolean).join(' ')
}

export function timingWords(timing: string | null, duration: string | null): string {
  return [timing, duration].filter(Boolean).join(', ')
}

// Answers that hold no strength of their own, so that none is shown beside them.
const NO_STRENGTH = new Set<Choice>(['stopped', 'mentioned', 'ask', 'not_medicine'])

/** Each strength once. */
function once(doses: string[]): string[] {
  return doses.filter((dose, at) => doses.findIndex((other) => sameStrength(other, dose)) === at)
}

/** Every strength a row has. */
function strengths({ paper, heard }: VisitLineOut): string[] {
  return once([paper?.dose, ...(heard?.doses ?? [])].filter((d): d is string => d != null))
}

/** A button says the fact; a row's line must never say more than is known or was answered. */
export function rowName(line: VisitLineOut): string {
  const { answer, paper, heard } = line
  if (line.part === 'last') return SAY.wasAnother
  // A line that is there only to keep an answer is called by the medicine the answer was about.
  if (line.about !== null)
    return answer?.text != null ? factOf(answer.text, answer.dose) : line.about
  if (line.part === 'medicine' || line.part === 'added') {
    const one = heard?.doses.length === 1 ? heard.doses[0]! : null
    if (answer !== null && NO_STRENGTH.has(answer.choice as Choice)) {
      const name = answer.text ?? heard?.name ?? paper?.name ?? SAY.aMedicine
      return factOf(name, answer.dose)
    }
    if (answer === null && heard !== null && line.why.includes('change'))
      return factOf(heard.name, one)
    const named = paper?.name ?? heard?.name
    if (
      answer === null &&
      named != null &&
      (line.why.includes('strength') || line.why.includes('doses'))
    ) {
      const all = strengths(line)
      if (all.length > 1) return `${named}, ${all.slice(0, -1).join(', ')} or ${all.at(-1)}?`
    }
  }
  if (answer?.text != null && line.part !== 'next_visit') return factOf(answer.text, answer.dose)
  if (line.part === 'medicine' || line.part === 'added') return recordName(line)
  if (line.part === 'next_visit') {
    const day = answer?.choice === 'typed' ? answer.text : line.day
    if (day != null) return longDay(day, true)
  }
  return line.words ?? ''
}

/** A medicine as it was printed or heard, whatever was answered for it. */
function recordName({ paper, heard }: VisitLineOut): string {
  if (paper?.name != null) return factOf(paper.name, paper.dose)
  if (heard !== null) return factOf(heard.name, heard.doses.length === 1 ? heard.doses[0]! : null)
  // A printed row whose name could not be read.
  return factOf(SAY.aMedicine, paper?.dose ?? null)
}

export const moreLines = (count: number): string =>
  count === 1 ? '1 more line from the visit' : `${count} more lines from the visit`

export const WHY_SENTENCES: Record<Exclude<Why, 'no_paper'>, string> = {
  other_name: 'It may be the same medicine under another name.', // after the names; see `sentence`
  change: 'It sounds as if this was stopped.',
  name: 'The two names are alike, but not the same.', // with a second name; see `sentence`
  strength: 'The recording and the prescription give different strengths.',
  doses: 'More than one strength was said.',
  no_dose: 'No strength was heard.',
  other_line: 'The lines say more about this medicine. Play them.',
  not_listed: 'This is on the prescription, and one line may be about it.',
  not_on_paper: 'This was heard, but is not on the prescription.',
  no_name: 'Arca could not read the name in this row of the prescription.',
  doubt: 'Arca is not sure it heard this right.',
  unplaced: 'A line that Arca could not place may be about this.',
  another_day: 'This prescription is from another day.',
  not_all_read: 'Arca could not read all of this visit.',
}
const WHY_ORDER = Object.keys(WHY_SENTENCES) as (keyof typeof WHY_SENTENCES)[]

/** How many strengths of this medicine the paper prints, each on a row of its own. */
function printedStrengths({ paper }: VisitLineOut, all: VisitLineOut[]): number {
  const { name, dose } = paper ?? {}
  if (name == null || dose == null) return 0
  const same = all.filter((other) => other.paper?.name?.toLowerCase() === name.toLowerCase())
  const doses = same.flatMap((other) => other.paper!.dose ?? [])
  return once([dose, ...doses]).length
}

/** Whether a row of this medicine was heard with a strength. */
function heardStrength(name: string | null | undefined, all: VisitLineOut[]): boolean {
  const called = name?.toLowerCase()
  return all.some(
    (other) =>
      called != null &&
      (other.heard?.doses.length ?? 0) > 0 &&
      [other.heard!.name, other.paper?.name].some((n) => n?.toLowerCase() === called),
  )
}

/** A reason as a sentence, or nothing where the sentence would not be true of this row. */
function sentence(
  line: VisitLineOut,
  why: keyof typeof WHY_SENTENCES,
  all: VisitLineOut[],
): string | null {
  const { paper, heard, other_names: others } = line
  if (why === 'other_name' && others.length > 0) {
    const where = paper === null ? 'is printed and was not heard' : 'was heard and is not printed'
    const which =
      others.length === 1 ? WHY_SENTENCES[why] : WHY_SENTENCES[why].replace('It', 'One of them')
    return `${others.join(' or ')} ${where}. ${which}`
  }
  if (why === 'change' && heard?.change === 'mentioned')
    return 'It sounds as if this was only talked about.'
  if (why === 'name' && !namesDiffer(line)) return 'The name may be longer than what Arca wrote.'
  if (why === 'strength') {
    const count = printedStrengths(line, all)
    if (heard === null) {
      if (heardStrength(paper?.name, all)) return 'Another strength of this medicine was heard.'
      const many = count === 2 ? 'two' : String(count)
      return count > 1 ? `The prescription prints ${many} strengths of this medicine.` : null
    }
    const printed = paper?.dose
    if (printed == null)
      return paper !== null && heard.doses.length > 0
        ? 'The prescription prints no strength.'
        : null
    if (!heard.doses.some((d) => !sameStrength(d, printed)))
      return count > 1 ? 'The prescription also prints another strength of this medicine.' : null
  }
  return WHY_SENTENCES[why]
}

/** At most two, in the order above. The head already says that there is no prescription. "Check
 * this" never stands without a reason. */
export function whySentences(line: VisitLineOut, all: VisitLineOut[] = []): string[] {
  const said = WHY_ORDER.filter((why) => line.why.includes(why))
    .map((why) => sentence(line, why, all))
    .filter((words) => words !== null)
    .slice(0, 2)
  if (said.length > 0 || rowState(line, all).text !== CHECK) return said
  return [line.state === 'same' ? SAY.bothAgree : SAY.notSettled]
}

// Where no reason has a question of its own.
const CHECK = 'Check this'
const QUESTIONS: [Why, string][] = [
  ['other_name', 'Same medicine?'],
  ['change', 'Stopped?'],
  ['strength', 'Which strength?'],
  ['doses', 'Which strength?'],
  ['no_dose', 'Strength not heard'],
  ['name', 'Which name?'],
  ['no_paper', 'Only heard'],
  ['not_on_paper', 'Only heard'],
  ['not_listed', 'Heard differently?'],
]

function question(line: VisitLineOut, all: VisitLineOut[]): string {
  if (line.part === 'test' || line.part === 'next_visit') return 'Keep it?'
  // A question is asked only where its sentence is said.
  const found = QUESTIONS.find(
    ([why]) => line.why.includes(why) && (why !== 'strength' || sentence(line, why, all) !== null),
  )
  if (found === undefined) return CHECK
  if (found[0] === 'name' && !namesDiffer(line)) return 'Whole name?'
  if (found[0] === 'change' && line.heard?.change === 'mentioned') return 'Only talked about?'
  return found[1]
}

const MEDICINE_ANSWERS: Record<Choice, string> = {
  paper: 'As printed',
  heard: 'As heard',
  stopped: 'Stopped',
  mentioned: 'Only talked about',
  typed: 'Typed in',
  not_medicine: 'Not a medicine',
  ask: 'Ask the doctor',
  keep: 'Kept',
  drop: 'Left out',
  nothing: 'Nothing for the note',
  not_heard: SAY.notHeardName,
}

export function answeredWords(choice: Choice): string {
  return MEDICINE_ANSWERS[choice]
}

/** What "mentioned" says on a row that may be another one under a second name. */
function mentionedAs(others: string[]): string {
  if (others.length === 0) return answeredWords('mentioned')
  return others.length === 1 ? `Same as ${others[0]}` : 'Same as one of these'
}

/** What stands at the right of a closed row. */
export function rowState(
  line: VisitLineOut,
  all: VisitLineOut[] = [], // the visit's lines: what else the paper prints
): { tone: Tone; text: string } {
  const { answer } = line
  // Its name is the question already.
  if (line.part === 'last')
    return answer === null ? { tone: 'ask', text: '' } : { tone: 'done', text: SAY.nothingElse }
  if (answer !== null) {
    if (line.state === 'same' && !line.needs && answer.choice === 'paper')
      return { tone: 'done', text: SAY.sameInBoth }
    if (line.part === 'added')
      return {
        tone: 'done',
        text: answer.choice === 'stopped' ? SAY.stopped : SAY.takingIt,
      }
    if (answer.choice === 'mentioned') return { tone: 'done', text: mentionedAs(line.other_names) }
    return { tone: 'done', text: answeredWords(answer.choice) }
  }
  // Its name is the thing missing; nothing here answers for it.
  if (line.why.includes('no_name') && !line.needs) return { tone: 'ask', text: SAY.nameNotRead }
  if (line.state === 'only_paper' && !line.needs)
    return { tone: 'quiet', text: 'Printed, name not heard' }
  return line.needs ? { tone: 'ask', text: question(line, all) } : { tone: 'quiet', text: '' }
}

/** Which record a strength is from, where the two offered differ. */
export function fromWords(line: VisitLineOut, given: VisitChoiceOut): string | null {
  if (given.choice !== 'paper' && given.choice !== 'heard') return null
  const dose = (of: Choice): string | null | undefined =>
    line.choices.find((c) => c.choice === of)?.dose
  const [paper, heard] = [dose('paper'), dose('heard')]
  if (paper == null || heard == null || paper === heard) return null
  return given.choice === 'paper' ? SAY.printedUnder : SAY.heardUnder
}

/** A button says the fact it puts in the note. */
export function choiceLabel(line: VisitLineOut, given: VisitChoiceOut): string {
  const part = line.part
  switch (given.choice) {
    case 'paper':
    case 'heard': {
      const fact = factOf(given.name, given.dose)
      const twice = line.choices.filter((c) => factOf(c.name, c.dose) === fact).length > 1
      return twice && given.choice === 'paper' ? `${fact}, still taking it` : fact
    }
    case 'stopped':
      return part === 'unplaced' || part === 'doubted' ? 'A medicine to stop' : SAY.stopped
    case 'typed':
      if (part === 'unplaced' || part === 'doubted') return 'A medicine to take'
      if (part === 'test') return 'Change the words'
      if (part === 'next_visit') return 'Another day'
      return 'Something else'
    case 'mentioned':
      return mentionedAs(line.other_names)
    case 'not_medicine':
      return 'Not a medicine'
    case 'ask':
      return SAY.askDoctor
    case 'keep':
      return part === 'next_visit' && line.day !== null ? `Keep ${longDay(line.day)}` : 'Keep'
    case 'drop':
      return 'Leave out'
    case 'not_heard': // never offered as a button
      return MEDICINE_ANSWERS.not_heard
    case 'nothing':
      if (part === 'last') return SAY.nothingElseWas
      return part === 'missing' ? SAY.nothingMissing : 'Nothing for the note'
  }
}

/** The medicine or line a sentence is about, by name alone. */
export function medicineOf(line: VisitLineOut): string {
  if (line.part === 'last') return leftName(line)
  return line.about ?? line.paper?.name ?? line.heard?.name ?? (rowName(line) || leftName(line))
}

/** An answer in words, as its button said it. */
export function saidWords(line: VisitLineOut, body: LineAnswerIn): string {
  if (body.choice === null) return ''
  if (body.text != null)
    return body.choice === 'stopped'
      ? `${factOf(body.text, body.dose ?? null)}, ${SAY.stopped}`
      : factOf(body.text, body.dose ?? null)
  const given = line.choices.find(
    (c) => c.choice === body.choice && (body.dose == null || c.dose === body.dose),
  )
  return given === undefined ? answeredWords(body.choice as Choice) : choiceLabel(line, given)
}

/** A day is written as a day, wherever it was stored or typed as figures. */
function written(text: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? longDay(text, true) : text
}

export const quoted = (text: string): string => `“${text}”`

/** A line with no medicine is called by what was said, which is a sentence of its own. */
export const callIt = (label: string): string => (/[.?!]$/.test(label) ? quoted(label) : label)

export const lineChanged = (words: string): string => `${words} The line has changed.`

export function notSaved(medicine: string, answer: string, gone: boolean): string {
  const words = `Your answer for ${callIt(medicine)} was not saved: ${written(answer)}.`
  return gone ? lineChanged(words) : words
}

/** A tick, or its taking away, that failed: what the note holds now. */
export function notTicked(line: string, back: boolean): string {
  return `Your answer was not saved: ${quoted(line)} is ${back ? 'still' : 'not'} in the note.`
}

/** Its row says "Same as ...", and that one may say the same. */
export function mayBeNowhere(line: VisitLineOut): string {
  const why = 'its row says that it is another one'
  return `${recordName(line)} may be missing from the note: ${why}. ${SAY.keepOnOne}`
}

/** Something was only emptied. */
export function changedNotSent(medicine: string): string {
  return `You changed ${callIt(medicine)} but did not use it.`
}

export function stopNotSaid(medicine: string): string {
  return `You tapped Stopped for ${callIt(medicine)} but did not say which one.`
}

/** Where the row has one name, the tap said which one. */
export function stopNotYet(medicine?: string): string {
  const of = medicine === undefined ? '' : ` for ${callIt(medicine)}`
  return `You tapped Stopped${of}, but the note does not say so yet.`
}

/** Of a note that cannot be changed here any more. */
export const CLOSED = {
  saved: 'This note is saved.',
  locked: 'This visit can no longer be changed here.',
  still: (what: string): string => `${what} is still in it.`,
  not: (what: string): string => `${what} is not in it.`,
  notAs: (what: string, words: string): string => `${what} is not in it: ${written(words)}.`,
  notStopped: (name: string): string => `It does not say that ${name} was stopped.`,
}

export function alsoTyped(text: string): string {
  return `You also typed ${written(text)}. A line holds one answer.`
}

export const typedFor = (medicine: string): string => `What you typed for ${callIt(medicine)}`

export function addWords(name: string, stopped: boolean): string {
  return stopped ? `Add ${name}, stopped` : `Add ${name}`
}

export function didNotUse(text: string, stopped: boolean, medicine?: string): string {
  const of = medicine === undefined ? '' : ` for ${callIt(medicine)}`
  return `You typed ${written(text)}${stopped ? ', stopped,' : ''}${of} but did not use it.`
}

export function didNotAdd(text: string, stopped: boolean): string {
  return `You typed ${text}${stopped ? ', stopped,' : ''} but did not add it.`
}

/** The answer given when the row showed something else. It is only said, never applied, and no
 * reason is given that could be false. */
export function beforeWords(before: VisitBeforeOut, row: string, others: string[] = []): string {
  const answer =
    before.choice === 'mentioned' ? mentionedAs(others) : answeredWords(before.choice as Choice)
  // A strength without words of the answer's own is that of the medicine it was about.
  const about = before.text ?? (before.dose === null ? null : before.name)
  if (about !== null) {
    const fact = written(factOf(about, before.dose))
    const other = [row, about].every((said) => !calls(said, before.name))
    const of = before.name !== null && other ? ` for ${before.name}` : ''
    return `Earlier answer${of}: ${fact}, ${answer.charAt(0).toLowerCase()}${answer.slice(1)}.`
  }
  const of = before.name !== null && !calls(row, before.name) ? ` for ${before.name}` : ''
  return `Earlier answer${of}: ${answer}.`
}

/** Whether these words are the medicine's name, alone or with its strength. */
function calls(said: string, name: string | null): boolean {
  if (name === null) return false
  const [words, called] = [said.toLowerCase(), name.toLowerCase()]
  return (
    words === called || (words.startsWith(`${called} `) && /\d/.test(words[called.length + 1]!))
  )
}

function leftName(line: VisitLineOut): string {
  if (line.about !== null) return line.about
  switch (line.part) {
    case 'test':
      return 'the tests'
    case 'next_visit':
      return 'the next visit'
    case 'missing':
      return 'the missing medicines'
    case 'unplaced':
    case 'doubted':
      return 'a line not placed'
    case 'last':
      return 'the last question'
    default:
      return line.paper?.name ?? line.heard?.name ?? 'a medicine'
  }
}

export function leftWords(visit: VisitOut): string {
  // Two rows of one medicine are two answers: "Telma (2)", so that the count adds up.
  const counts = new Map<string, number>()
  for (const line of visit.lines.filter((l) => l.needs && !l.answer))
    counts.set(leftName(line), (counts.get(leftName(line)) ?? 0) + 1)
  const all = [...counts]
  const shown = all.slice(0, 3).map(([name, n]) => (n > 1 ? `${name} (${n})` : name))
  const rest = all.slice(3).reduce((sum, [, n]) => sum + n, 0)
  if (rest > 0) shown.push(`and ${rest} more`)
  const count = `${visit.left} ${visit.left === 1 ? 'answer' : 'answers'} left`
  return shown.length === 0 ? count : `${count}: ${shown.join(', ')}`
}

/** Whether the paper and the recording name a line differently. */
export function namesDiffer(line: Pick<VisitLineOut, 'heard' | 'paper'>): boolean {
  const heard = line.heard?.name
  const paper = line.paper?.name
  return heard != null && paper != null && heard.toLowerCase() !== paper.toLowerCase()
}

/** Both records, for a line the doctor is to be asked about. */
export function bothRecords(line: VisitSettledOut): string {
  const doses = line.heard?.doses.join(' and ') ?? ''
  // With two names, each record says whose strength it is.
  const two = namesDiffer(line)
  const heard = two ? factOf(line.heard!.name, doses || null) : doses
  const printed = two ? factOf(line.paper!.name, line.paper!.dose) : (line.paper?.dose ?? '')
  return [printed && `${printed} on the prescription`, heard && `${heard} heard`]
    .filter(Boolean)
    .join(', ')
}

/** Whether a person gave this line's answer, so that it can be taken back. */
export function byPerson(line: VisitLineOut, visit: VisitOut): boolean {
  const { answer } = line
  if (answer === null) return false
  if (line.state === 'same' && !line.needs && answer.choice === 'paper') return false
  // Beside a next visit that is kept, the others are left out by themselves.
  if (line.part === 'next_visit' && answer.choice === 'drop')
    return !visit.lines.some(
      (l) => l.part === 'next_visit' && ['keep', 'typed'].includes(l.answer?.choice ?? ''),
    )
  return true
}
