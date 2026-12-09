// The Add screen: choose A paper or A card, take or pick pages into one tray, send each paper
// to the Mac with stable client ids across retries, and watch the recent list as it files.
import { useCallback, useId, useRef, useState, type ChangeEvent } from 'react'

import { Icon } from '../app/icons.tsx'
import { useReach } from '../app/reach.ts'
import { CardUpload } from '../inbox/CardUpload.tsx'
import { SecretsDialog } from '../inbox/SecretsDialog.tsx'
import { PageStrip } from './PageStrip.tsx'
import { PaperList } from './PaperList.tsx'
import { addFilesToTray, removeEntryFromTray, type RefusedPick, type TrayPaper } from './pick.ts'
import { sendPaper } from './send.ts'
import { usePapers } from './usePapers.ts'

function paperLabel(files: File[]): string {
  const first = files[0]?.name ?? 'paper'
  const rest = files.length - 1
  return rest > 0 ? `${first} and ${rest} more` : first
}

export function AddPage({ onChanged }: { onChanged?: () => void }) {
  const { recent, state, error, refresh } = usePapers()
  const { reach } = useReach()
  const [mode, setMode] = useState<'paper' | 'card'>('paper')
  const [cardOpen, setCardOpen] = useState(false)
  const [prevReach, setPrevReach] = useState(reach)
  const [papers, setPapers] = useState<TrayPaper[]>([])
  const [refused, setRefused] = useState<RefusedPick[]>([])
  const [sending, setSending] = useState(false)
  const [unlockOpen, setUnlockOpen] = useState(false)
  const groupName = useId()

  if (reach !== prevReach) {
    setPrevReach(reach)
    // Close CardUpload if reach drops so it does not reopen on its own when the Mac returns.
    if (prevReach === 'ok' && reach !== 'ok') setCardOpen(false)
  }

  const takeRef = useRef<HTMLInputElement>(null)
  const photosRef = useRef<HTMLInputElement>(null)
  const filesRef = useRef<HTMLInputElement>(null)

  const handlePick = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const added = Array.from(event.target.files ?? [])
      event.target.value = ''
      if (added.length === 0) return
      const next = addFilesToTray(papers, added)
      setPapers(next.tray)
      // Drop earlier pick-time refusals, keep server refusals for papers still waiting in the tray.
      setRefused((prev) => [...prev.filter((r) => r.paperClientId !== undefined), ...next.refused])
    },
    [papers],
  )

  const handleRemove = useCallback(
    (entryId: string) => {
      const next = removeEntryFromTray(papers, entryId)
      setPapers(next.tray)
      setRefused((prev) =>
        prev.filter(
          (r) => r.paperClientId !== undefined && !next.changedClientIds.has(r.paperClientId),
        ),
      )
    },
    [papers],
  )

  const handleSend = useCallback(async () => {
    if (sending || papers.length === 0) return
    setSending(true)
    setRefused([])
    const failures: RefusedPick[] = []
    let sentAny = false
    for (const paper of papers) {
      setPapers((prev) =>
        prev.map((p) => (p.clientId === paper.clientId ? { ...p, tried: true } : p)),
      )
      const files = paper.entries.map((e) => e.file)
      try {
        await sendPaper({ clientId: paper.clientId, pages: files, kind: paper.kind })
        sentAny = true
        setPapers((prev) => prev.filter((p) => p.clientId !== paper.clientId))
      } catch (reason) {
        failures.push({
          name: paperLabel(files),
          reason: (reason as Error).message,
          paperClientId: paper.clientId,
        })
      }
    }
    setRefused(failures)
    setSending(false)
    if (sentAny) {
      refresh()
      onChanged?.()
    }
  }, [sending, papers, refresh, onChanged])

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
            onChange={() => {
              setMode('paper')
              setCardOpen(false)
            }}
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

      {mode === 'card' && (
        <div className="add-card-panel">
          {reach !== 'ok' ? (
            <p className="add-card-away" role="alert">
              A card needs the Mac. Try again when it is back.
            </p>
          ) : (
            <>
              <p className="add-card-note">
                A card is read on the Mac. Its number and security code are never shown here.
              </p>
              <button
                type="button"
                className="add-picker add-card-button"
                aria-haspopup="dialog"
                onClick={() => setCardOpen(true)}
              >
                <Icon name="card" />
                <span>Upload a card</span>
              </button>
            </>
          )}
        </div>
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
              aria-hidden="true"
              className="visually-hidden"
              tabIndex={-1}
              onChange={handlePick}
            />
            <input
              ref={photosRef}
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              aria-hidden="true"
              className="visually-hidden"
              tabIndex={-1}
              onChange={handlePick}
            />
            <input
              ref={filesRef}
              type="file"
              accept="application/pdf,image/*,.heic,.heif"
              multiple
              aria-hidden="true"
              className="visually-hidden"
              tabIndex={-1}
              onChange={handlePick}
            />
          </div>

          <PageStrip
            papers={papers}
            refused={refused}
            sending={sending}
            onRemove={handleRemove}
            onSend={() => void handleSend()}
          />
        </>
      )}

      <PaperList recent={recent} state={state} error={error} onUnlock={() => setUnlockOpen(true)} />

      <CardUpload
        open={mode === 'card' && reach === 'ok' && cardOpen}
        onClose={() => setCardOpen(false)}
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
