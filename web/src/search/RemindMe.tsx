// The quiet "Remind me" under a list row that has a date to come. Before a click it is a link-
// styled button; after, the line "Reminder set for <date>" with Undo for ten seconds. The line
// is always in a live region that is already on the page, so a screen reader hears it.
import { formatDate } from '../common/format.ts'
import { typeLabel } from '../common/labels.ts'
import type { RemindState } from './useRemindMe.ts'

export function RemindMe({
  doc,
  docType,
  due,
  state,
  busy,
  onRemind,
  onUndo,
}: {
  doc: string
  docType: string
  due: string
  state: RemindState | undefined
  busy: boolean
  onRemind: (doc: string, due: string) => void
  onUndo: (doc: string) => void
}) {
  const set = state?.set ?? null
  const guarded = (action: () => void) => () => {
    if (!busy) action()
  }
  return (
    <div className="list-remind">
      {set === null && (
        <button
          type="button"
          className="link-button remind-link"
          aria-label={`Remind me of ${typeLabel(docType)} on ${formatDate(due)}`}
          aria-disabled={busy || undefined}
          onClick={guarded(() => onRemind(doc, due))}
        >
          Remind me
        </button>
      )}
      <output className="remind-note">
        {set !== null && (
          <>
            <span>
              {set.existing ? 'Reminder already set for' : 'Reminder set for'} {formatDate(set.due)}
              {set.first != null && ` (first reminder ${formatDate(set.first)})`}
            </span>
            {set.undoable && (
              <button
                type="button"
                className="link-button remind-undo"
                aria-label={`Undo the reminder for ${typeLabel(docType)}`}
                aria-disabled={busy || undefined}
                onClick={guarded(() => onUndo(doc))}
              >
                Undo
              </button>
            )}
          </>
        )}
      </output>
      {state?.error != null && (
        <p className="remind-error" role="alert">
          {state.error}
        </p>
      )}
    </div>
  )
}
