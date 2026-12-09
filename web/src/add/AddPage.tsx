// The Add screen: choose A paper or A card, take or pick pages into one tray, send each paper
// to the Mac, and watch the recent list as it files.
import { useCallback, useId, useMemo, useRef, useState, type ChangeEvent } from 'react'

import { Icon } from '../app/icons.tsx'
import { useReach } from '../app/reach.ts'
import { CardUpload } from '../inbox/CardUpload.tsx'
import { SecretsDialog } from '../inbox/SecretsDialog.tsx'
import { PageStrip, type TrayEntry } from './PageStrip.tsx'
import { PaperList } from './PaperList.tsx'
import { planPapers, type RefusedPick } from './pick.ts'
import { sendPaper } from './send.ts'
import { usePapers } from './usePapers.ts'

export function AddPage({ onChanged }: { onChanged?: () => void }) {
  const { recent, refresh } = usePapers()
  const { reach } = useReach()
  const [mode, setMode] = useState<'paper' | 'card'>('paper')
  const [entries, setEntries] = useState<TrayEntry[]>([])
  const [refused, setRefused] = useState<RefusedPick[]>([])
  const [sending, setSending] = useState(false)
  const [unlockOpen, setUnlockOpen] = useState(false)
  const groupName = useId()

  const takeRef = useRef<HTMLInputElement>(null)
  const photosRef = useRef<HTMLInputElement>(null)
  const filesRef = useRef<HTMLInputElement>(null)

  const planned = useMemo(() => planPapers(entries.map((e) => e.file)), [entries])

  const handlePick = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const added = Array.from(event.target.files ?? [])
      event.target.value = ''
      if (added.length === 0) return
      const addedEntries: TrayEntry[] = added.map((file) => ({ id: crypto.randomUUID(), file }))
      const combined = [...entries, ...addedEntries]
      const next = planPapers(combined.map((e) => e.file))
      const keptFiles = new Set(next.papers.flatMap((p) => p.pages))
      setEntries(combined.filter((e) => keptFiles.has(e.file)))
      setRefused(next.refused)
    },
    [entries],
  )

  const handleRemove = useCallback((id: string) => {
    setEntries((prev) => prev.filter((e) => e.id !== id))
    setRefused([])
  }, [])

  const handleSend = useCallback(async () => {
    if (sending || planned.papers.length === 0) return
    setSending(true)
    setRefused([])
    const failures: RefusedPick[] = []
    let sentAny = false
    for (const paper of planned.papers) {
      try {
        await sendPaper(paper)
        sentAny = true
        const sentFiles = new Set(paper.pages)
        setEntries((prev) => prev.filter((e) => !sentFiles.has(e.file)))
      } catch (reason) {
        failures.push({
          name: paper.pages.map((f) => f.name).join(', '),
          reason: (reason as Error).message,
        })
      }
    }
    setRefused(failures)
    setSending(false)
    if (sentAny) {
      refresh()
      onChanged?.()
    }
  }, [sending, planned.papers, refresh, onChanged])

  return (
    <div className="add-page">
      <h1 tabIndex={-1}>Add</h1>

      <div role="radiogroup" aria-label="What to add" className="add-kinds">
        <label className="add-kind" data-checked={mode === 'paper'}>
          <input
            type="radio"
            className="visually-hidden"
            name={groupName}
            value="paper"
            checked={mode === 'paper'}
            onChange={() => setMode('paper')}
          />
          {mode === 'paper' && <Icon name="check" />}
          <span>A paper</span>
        </label>
        <label className="add-kind" data-checked={mode === 'card'}>
          <input
            type="radio"
            className="visually-hidden"
            name={groupName}
            value="card"
            checked={mode === 'card'}
            onChange={() => setMode('card')}
          />
          {mode === 'card' && <Icon name="check" />}
          <span>A card</span>
        </label>
      </div>

      {mode === 'card' && reach !== 'ok' && (
        <p className="add-card-away" role="alert">
          A card needs the Mac. Try again when it is back.
        </p>
      )}

      {mode === 'paper' && (
        <>
          <div className="add-pickers">
            <button
              type="button"
              className="add-picker"
              disabled={sending}
              onClick={() => takeRef.current?.click()}
            >
              <Icon name="camera" />
              <span>Take a photo</span>
            </button>
            <button
              type="button"
              className="add-picker"
              disabled={sending}
              onClick={() => photosRef.current?.click()}
            >
              <Icon name="image" />
              <span>Photos</span>
            </button>
            <button
              type="button"
              className="add-picker"
              disabled={sending}
              onClick={() => filesRef.current?.click()}
            >
              <Icon name="folder" />
              <span>Files</span>
            </button>
            <input
              ref={takeRef}
              type="file"
              accept="image/*"
              capture="environment"
              aria-label="Take a photo"
              className="visually-hidden"
              tabIndex={-1}
              onChange={handlePick}
            />
            <input
              ref={photosRef}
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              aria-label="Photos"
              className="visually-hidden"
              tabIndex={-1}
              onChange={handlePick}
            />
            <input
              ref={filesRef}
              type="file"
              accept="application/pdf,image/*,.heic,.heif"
              multiple
              aria-label="Files"
              className="visually-hidden"
              tabIndex={-1}
              onChange={handlePick}
            />
          </div>

          <PageStrip
            entries={entries}
            papers={planned.papers}
            refused={refused}
            sending={sending}
            onRemove={handleRemove}
            onSend={() => void handleSend()}
          />
        </>
      )}

      <PaperList recent={recent} onUnlock={() => setUnlockOpen(true)} />

      <CardUpload
        open={mode === 'card' && reach === 'ok'}
        onClose={() => setMode('paper')}
        onDone={() => {
          refresh()
          onChanged?.()
        }}
      />

      <SecretsDialog
        open={unlockOpen}
        onClose={() => setUnlockOpen(false)}
        onDone={() => {
          refresh()
          onChanged?.()
        }}
      />
    </div>
  )
}
