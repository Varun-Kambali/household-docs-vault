// The Inbox: the one question the filer could not settle comes first, then the activity log. The
// batch bar reads itself while work is going on, and the lists read themselves again each time it
// does. Cards and the secrets file sit in the heading row.
import { useCallback, useState } from 'react'

import { Icon } from '../app/icons.tsx'
import { Region } from '../app/Region.tsx'
import { usePersonMarks } from '../common/personColour.ts'
import { Activity } from './Activity.tsx'
import { CardUpload } from './CardUpload.tsx'
import { FilingNotice, type Pending } from './FilingNotice.tsx'
import { NeedsALook, type Focus } from './NeedsALook.tsx'
import { Progress } from './Progress.tsx'
import { SecretsDialog } from './SecretsDialog.tsx'
import { VisitRows } from '../visits/VisitRows.tsx'
import { useNeedsALook } from './useNeedsALook.ts'
import { useProgress } from './useProgress.ts'

export function InboxPage({
  onChanged,
  focusItem,
  toActivity = false,
}: {
  onChanged: () => void
  focusItem?: number
  toActivity?: boolean
}) {
  const { progress, version: worked, poke } = useProgress()
  const [mine, setMine] = useState(0)
  const version = worked + mine
  const { items, error } = useNeedsALook(version)
  const marks = usePersonMarks()
  const [pending, setPending] = useState<Pending[]>([])
  const [focus, setFocus] = useState<Focus | null>(() =>
    focusItem !== undefined ? { id: focusItem, n: 1 } : null,
  )
  const [lastFocusItem, setLastFocusItem] = useState<number | undefined>(focusItem)
  if (focusItem !== lastFocusItem) {
    setLastFocusItem(focusItem)
    if (focusItem !== undefined) setFocus((was) => ({ id: focusItem, n: (was?.n ?? 0) + 1 }))
  }
  const [dialog, setDialog] = useState<'card' | 'secrets' | null>(null)

  const changed = useCallback(() => {
    setMine((n) => n + 1)
    poke()
    onChanged()
  }, [poke, onChanged])
  const done = useCallback(
    (id: number) => setPending((have) => have.filter((p) => p.id !== id)),
    [],
  )
  const close = useCallback(() => setDialog(null), [])

  const state = error !== null && items === null ? 'error' : items === null ? 'loading' : 'full'

  return (
    <div className="inbox-screen">
      <div className="inbox-head">
        <h1 tabIndex={-1}>Inbox</h1>
        <div className="inbox-tools">
          <button type="button" className="b s" onClick={() => setDialog('card')}>
            <Icon name="card" />
            <span>Upload a card</span>
          </button>
          <button type="button" className="b s" onClick={() => setDialog('secrets')}>
            <Icon name="lock" />
            <span>Secrets file</span>
          </button>
        </div>
      </div>
      <Progress progress={progress} />
      <FilingNotice pending={pending} version={version} onChanged={changed} onDone={done} />
      <VisitRows version={version} />
      <section aria-labelledby="needs-title" className="inbox-section">
        <h2 id="needs-title" tabIndex={-1}>
          Needs a look
        </h2>
        {error !== null && items !== null && (
          <p className="region-error" role="alert">
            {error}
          </p>
        )}
        <Region state={state} what="the Inbox" error={error ?? undefined}>
          <NeedsALook
            items={items ?? []}
            focus={focus}
            marks={marks}
            onChanged={changed}
            onAnswered={(seen) =>
              setPending((have) => [
                ...have.filter((p) => !seen.some((s) => s.id === p.id)),
                ...seen.map((s) => ({ ...s, at: Date.now() })),
              ])
            }
          />
        </Region>
      </section>
      <Activity
        version={version}
        arrive={toActivity}
        onChanged={changed}
        onShow={(id) => {
          setFocus((was) => ({ id, n: (was?.n ?? 0) + 1 }))
          document.getElementById('needs-title')?.focus()
        }}
      />
      <CardUpload open={dialog === 'card'} onClose={close} onDone={changed} />
      <SecretsDialog open={dialog === 'secrets'} onClose={close} onDone={changed} />
    </div>
  )
}
