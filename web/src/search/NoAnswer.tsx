// The app declined to answer. It says why in a sentence and never shows a guessed value; the
// closest files are the finder rows under it.
import type { ReactNode } from 'react'

import type { NoAnswerOut } from '../api/types.ts'
import { reasonSentence } from './reasons.ts'

export function NoAnswer({
  reason,
  unread,
  hasRows,
  reading = null,
}: {
  reason: NoAnswerOut['reason']
  unread: string[]
  hasRows: boolean
  reading?: ReactNode
}) {
  // "Last electricity bill" asks for a paper. When it is there and only its date is unsure, saying
  // that there is no answer would send the person away from the file they wanted.
  const title = reason === 'newest_unsure' ? 'Not sure which is the newest' : 'No direct answer'
  return (
    <section className="no-answer" aria-label={title}>
      <p className="no-answer-title">{title}.</p>
      <p className="no-answer-reason">{reasonSentence(reason, unread)}</p>
      {reading}
      {hasRows && <p className="hint">The closest files:</p>}
    </section>
  )
}
