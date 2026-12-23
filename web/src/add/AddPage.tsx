// The Add screen: choose A paper or A card, take or pick pages into one tray held above the
// sign-in gate, hold every paper in IndexedDB on Send before uploading, and watch Recent.
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from 'react'

import { Icon } from '../app/icons.tsx'
import { navigate } from '../app/location.ts'
import { PhoneThemeSwitch } from '../app/PhoneThemeSwitch.tsx'
import { useReachState } from '../app/reach.ts'
import { useSession } from '../app/useSession.ts'
import { usePeopleList } from '../common/usePeopleList.ts'
import { CardUpload } from '../inbox/CardUpload.tsx'
import { SecretsDialog } from '../inbox/SecretsDialog.tsx'
import { holdPaper, useHeldPapers } from './heldStore.ts'
import { PageStrip } from './PageStrip.tsx'
import { PaperList } from './PaperList.tsx'
import { sendHeld, useSendingClientId } from './sender.ts'
import { shareProblem } from './share.ts'
import {
  addSendRefusal,
  choosePerson,
  clearTray,
  paperLabel,
  pickFilesToTray,
  removeTrayEntry,
  setRefused,
  setTray,
  takeShared,
  useTrayState,
} from './trayStore.ts'
import type { TrayPaper } from './pick.ts'
import { usePapers } from './usePapers.ts'

const STORAGE_FULL =
  "This phone is out of space. The paper wasn't kept; it is still in your Photos or Files."
const HOLD_FAILED = 'This phone could not keep the paper. Try again.'

export function AddPage({ onChanged }: { onChanged?: () => void }) {
  const { recent, state, error, refresh } = usePapers()
  const { reach } = useReachState()
  const held = useHeldPapers()
  const sendingClientId = useSendingClientId()
  const { tray: papers, refused } = useTrayState()
  const [mode, setMode] = useState<'paper' | 'card'>('paper')
  const [cardOpen, setCardOpen] = useState(false)
  const [prevReach, setPrevReach] = useState(reach)
  const [holding, setHolding] = useState(false)
  const [unlockOpen, setUnlockOpen] = useState(false)
  const [sends, setSends] = useState(0)
  const groupName = useId()
  const recordings = papers.some((paper) => paper.kind === 'recording')
  const { device } = useSession()
  const { people, error: noPeople } = usePeopleList()
  // The choice on the recording's row, else the phone's own person; a person no longer in the
  // household is no choice. Without the list to choose from, nobody is sent and the Mac asks: a
  // phone's own person, sent unseen, would file another person's visit as theirs.
  const whoseVisit = useCallback(
    (paper: TrayPaper): string => {
      const id = paper.person ?? device?.person ?? ''
      return people?.some((p) => p.id === id) ? id : ''
    },
    [device, people],
  )

  // What another app shared is waiting on the phone; a share that did not arrive says so in the
  // address, which is then put right so the reason is not repeated.
  useEffect(() => {
    const problem = shareProblem(window.location.search)
    if (problem !== null) navigate('/add', { replace: true })
    const take = (): Promise<void> => takeShared().catch(() => undefined)
    void take().then(() => {
      if (problem !== null) addSendRefusal(problem)
    })
    // The worker before this one, in charge until Reload, writes where only a new look finds it.
    const lookAgain = (): void => {
      if (document.visibilityState === 'visible') void take()
    }
    window.addEventListener('focus', lookAgain)
    document.addEventListener('visibilitychange', lookAgain)
    return () => {
      window.removeEventListener('focus', lookAgain)
      document.removeEventListener('visibilitychange', lookAgain)
    }
  }, [])

  // The paper just sent is the answer to Send. On a short phone, with the Mac away, the reach line
  // pushes it under the bottom bar, so it is brought into view.
  useEffect(() => {
    if (sends > 0) document.querySelector('.paper-row')?.scrollIntoView?.({ block: 'nearest' })
  }, [sends])

  useEffect(() => {
    if (prevReach !== 'ok' && reach === 'ok') {
      refresh()
    }
  }, [prevReach, reach, refresh])

  if (reach !== prevReach) {
    setPrevReach(reach)
    // Close CardUpload if reach drops so it does not reopen on its own when the Mac returns.
    if (prevReach === 'ok' && reach !== 'ok') setCardOpen(false)
  }

  const takeRef = useRef<HTMLInputElement>(null)
  const photosRef = useRef<HTMLInputElement>(null)
  const filesRef = useRef<HTMLInputElement>(null)

  const handlePick = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const added = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (added.length === 0) return
    pickFilesToTray(added)
  }, [])

  const handleRemove = useCallback((entryId: string) => {
    removeTrayEntry(entryId)
  }, [])

  const handleSend = useCallback(async () => {
    if (holding || papers.length === 0) return
    setHolding(true)
    setRefused([])
    const snapshot = papers
    let heldAny = false
    try {
      for (let i = 0; i < snapshot.length; i += 1) {
        const paper = snapshot[i]!
        const files = paper.entries.map((e) => e.file)
        const names = files.map((f) => f.name)
        let stored: 'ok' | 'no-space'
        try {
          const person = paper.kind === 'recording' ? whoseVisit(paper) : ''
          stored = await holdPaper({
            clientId: paper.clientId,
            pages: files,
            names,
            ...(person === '' ? {} : { person }),
          })
        } catch {
          setTray(snapshot.slice(i))
          setRefused([
            { name: paperLabel(names), reason: HOLD_FAILED, paperClientId: paper.clientId },
          ])
          return
        }
        if (stored === 'no-space') {
          setTray(snapshot.slice(i))
          setRefused([
            { name: paperLabel(names), reason: STORAGE_FULL, paperClientId: paper.clientId },
          ])
          return
        }
        heldAny = true
      }
      clearTray()
    } finally {
      setHolding(false)
      if (heldAny) {
        setSends((n) => n + 1)
        void sendHeld()
          .then((result) => {
            if (result.sent > 0) {
              refresh()
              onChanged?.()
            }
          })
          .catch(() => undefined)
      }
    }
  }, [holding, papers, refresh, onChanged, whoseVisit])

  return (
    <div className="add-page">
      <div className="page-head">
        <h1 tabIndex={-1}>Add</h1>
        <PhoneThemeSwitch />
      </div>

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
              <Icon name="clock" />
              <span>A card needs the Mac. Try again when it is back.</span>
            </p>
          ) : (
            <div className="add-ways">
              <button
                type="button"
                className="add-picker add-way add-card-button"
                aria-haspopup="dialog"
                aria-labelledby={`${groupName}-card-title`}
                aria-describedby={`${groupName}-card-sub`}
                onClick={() => setCardOpen(true)}
              >
                <span className="add-way-well" aria-hidden="true">
                  <Icon name="card" />
                </span>
                <span className="add-way-copy">
                  <span id={`${groupName}-card-title`} className="add-way-title">
                    Upload a card
                  </span>
                  <span id={`${groupName}-card-sub`} className="add-way-sub">
                    Read on the Mac. Its number and security code are never shown here.
                  </span>
                </span>
                <span className="add-way-chev" aria-hidden="true">
                  <Icon name="chev" />
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {mode === 'paper' && (
        <>
          <div className="add-pickers add-ways">
            <button
              type="button"
              className="add-picker add-way"
              disabled={holding}
              aria-labelledby={`${groupName}-take-title`}
              aria-describedby={`${groupName}-take-sub`}
              onClick={() => takeRef.current?.click()}
            >
              <span className="add-way-well" aria-hidden="true">
                <Icon name="camera" />
              </span>
              <span className="add-way-copy">
                <span id={`${groupName}-take-title`} className="add-way-title">
                  Take a photo
                </span>
                <span id={`${groupName}-take-sub`} className="add-way-sub">
                  Photograph each page
                </span>
              </span>
              <span className="add-way-chev" aria-hidden="true">
                <Icon name="chev" />
              </span>
            </button>
            <button
              type="button"
              className="add-picker add-way"
              disabled={holding}
              aria-labelledby={`${groupName}-photos-title`}
              aria-describedby={`${groupName}-photos-sub`}
              onClick={() => photosRef.current?.click()}
            >
              <span className="add-way-well" aria-hidden="true">
                <Icon name="image" />
              </span>
              <span className="add-way-copy">
                <span id={`${groupName}-photos-title`} className="add-way-title">
                  Choose from Photos
                </span>
                <span id={`${groupName}-photos-sub`} className="add-way-sub">
                  Every page of one paper
                </span>
              </span>
              <span className="add-way-chev" aria-hidden="true">
                <Icon name="chev" />
              </span>
            </button>
            <button
              type="button"
              className="add-picker add-way"
              disabled={holding}
              aria-labelledby={`${groupName}-files-title`}
              aria-describedby={`${groupName}-files-sub`}
              onClick={() => filesRef.current?.click()}
            >
              <span className="add-way-well" aria-hidden="true">
                <Icon name="folder" />
              </span>
              <span className="add-way-copy">
                <span id={`${groupName}-files-title`} className="add-way-title">
                  Choose a file
                </span>
                <span id={`${groupName}-files-sub`} className="add-way-sub">
                  PDFs, scans and recordings
                </span>
              </span>
              <span className="add-way-chev" aria-hidden="true">
                <Icon name="chev" />
              </span>
            </button>
          </div>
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
            accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"
            multiple
            aria-hidden="true"
            className="visually-hidden"
            tabIndex={-1}
            onChange={handlePick}
          />

          <PageStrip
            papers={papers}
            visit={
              recordings
                ? {
                    people,
                    // A sleeping Mac may never answer, so away counts as no list.
                    peopleMissing: noPeople !== null || reach !== 'ok',
                    whose: whoseVisit,
                    onWhose: choosePerson,
                  }
                : null
            }
            refused={refused}
            sending={holding}
            onRemove={handleRemove}
            onSend={() => void handleSend()}
          />
        </>
      )}

      <PaperList
        held={held}
        sendingClientId={sendingClientId}
        recent={recent}
        state={state}
        error={error}
        macAway={reach !== 'ok'}
        onUnlock={() => setUnlockOpen(true)}
      />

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
