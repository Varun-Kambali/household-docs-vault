// Signed-in devices: every phone that has signed in with the household password, when it was last
// used, and a way to rename it or sign it out. This device is marked. The Mac needs no sign-in,
// so it never has a Sign out. Signing out another device asks first, because that phone then
// needs the password again; signing out this one is what the person just pressed.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { DeviceOut } from '../api/types.ts'
import { Dialog } from '../common/Dialog.tsx'
import { formatDate } from '../common/format.ts'
import { formatWhen } from '../inbox/steps.ts'
import { Icon, type IconName } from './icons.tsx'
import { Region } from './Region.tsx'
import { useSession } from './useSession.ts'

const DAY_MS = 86_400_000

function localDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
}

// "Last used today", "yesterday", or the day.
function lastUsedWords(iso: string, now: Date = new Date()): string {
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return 'Last used at a time that cannot be read'
  const ago = Math.round((localDay(now) - localDay(then)) / DAY_MS)
  if (ago <= 0) return 'Last used today'
  if (ago === 1) return 'Last used yesterday'
  const pad = (n: number): string => String(n).padStart(2, '0')
  const day = `${then.getFullYear()}-${pad(then.getMonth() + 1)}-${pad(then.getDate())}`
  return `Last used ${formatDate(day)}`
}

function deviceIcon(platform: string): IconName {
  return platform === 'android' || platform === 'iphone' || platform === 'ios' ? 'phone' : 'monitor'
}

type Phase = { name: 'loading' } | { name: 'error'; text: string } | { name: 'ready' }

export function Devices() {
  const { signOut } = useSession()
  const [phase, setPhase] = useState<Phase>({ name: 'loading' })
  const [devices, setDevices] = useState<DeviceOut[]>([])
  const [renaming, setRenaming] = useState<string | null>(null)
  const [leaving, setLeaving] = useState<DeviceOut | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const back = useRef<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    api<DeviceOut[]>('/v1/devices', { signal: controller.signal })
      .then((list) => {
        setDevices(list)
        setPhase({ name: 'ready' })
      })
      .catch((error: unknown) => {
        if (isAbort(error)) return
        setPhase({ name: 'error', text: (error as Error).message })
      })
    return () => controller.abort()
  }, [])

  // After a rename ends, the keyboard returns to that device's Rename button.
  useEffect(() => {
    if (renaming === null && back.current !== null) {
      document.getElementById(`rename-${back.current}`)?.focus()
      back.current = null
    }
  }, [renaming])

  async function endIt(device: DeviceOut): Promise<void> {
    setProblem(null)
    try {
      if (device.this_device) {
        await signOut()
        return
      }
      await api<void>(`/v1/devices/${encodeURIComponent(device.id)}`, { method: 'DELETE' })
      setDevices((list) => list.filter((d) => d.id !== device.id))
      setLeaving(null)
    } catch (error) {
      setProblem((error as Error).message)
    }
  }

  return (
    <div className="devices">
      <h1 tabIndex={-1}>Signed-in devices</h1>
      <p className="devices-lead">
        A phone stays signed in for 30 days. Sign one out and it needs the household password again.
      </p>
      <Region
        state={phase.name === 'ready' ? (devices.length === 0 ? 'empty' : 'full') : phase.name}
        empty="No phone is signed in."
        what="devices"
        error={phase.name === 'error' ? phase.text : undefined}
      >
        <section className="group devices-sheet" aria-labelledby="devices-sheet-title">
          <div className="group-head">
            <span className="group-tile" aria-hidden="true">
              <Icon name="phone" />
            </span>
            <h2 id="devices-sheet-title">Signed-in devices</h2>
            <span className="group-count">{devices.length}</span>
          </div>
          <ul className="group-rows device-list">
            {devices.map((device) => (
              <li key={device.id} className="device">
                {renaming === device.id ? (
                  <RenameForm
                    device={device}
                    onDone={(renamed) => {
                      if (renamed !== null)
                        setDevices((list) => list.map((d) => (d.id === device.id ? renamed : d)))
                      back.current = device.id
                      setRenaming(null)
                    }}
                  />
                ) : (
                  <>
                    <span className="device-icon" aria-hidden="true">
                      <Icon name={deviceIcon(device.platform)} />
                    </span>
                    <div className="device-main">
                      <div className="device-title">
                        <span className="device-name">{device.name}</span>
                        {device.this_device && (
                          <span className="tag device-this">
                            <Icon name="check" />
                            <span>This device</span>
                          </span>
                        )}
                      </div>
                      <div className="device-meta">{lastUsedWords(device.last_used)}</div>
                      {(device.reveals ?? []).length > 0 && (
                        <ul
                          className="device-reveals"
                          aria-label={`Card reveals on ${device.name}`}
                        >
                          {(device.reveals ?? []).map((rev, index) => (
                            <li
                              key={`${rev.document_id}-${rev.at}-${index}`}
                              className="device-reveal"
                            >
                              {rev.title}, <time dateTime={rev.at}>{formatWhen(rev.at)}</time>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="device-actions">
                      <button
                        id={`rename-${device.id}`}
                        type="button"
                        className="button"
                        aria-label={`Rename ${device.name}`}
                        onClick={() => setRenaming(device.id)}
                      >
                        Rename
                      </button>
                      {device.platform !== 'mac' && (
                        <button
                          type="button"
                          className="button button-danger"
                          aria-label={`Sign out ${device.name}`}
                          onClick={() => {
                            if (device.this_device) void endIt(device)
                            else {
                              setProblem(null)
                              setLeaving(device)
                            }
                          }}
                        >
                          Sign out
                        </button>
                      )}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
        {problem !== null && leaving === null && (
          <p className="region-error" role="alert">
            {problem}
          </p>
        )}
      </Region>
      <Dialog
        open={leaving !== null}
        title={leaving === null ? '' : `Sign out ${leaving.name}?`}
        onClose={() => setLeaving(null)}
      >
        <p>That device needs the household password to get back in.</p>
        {problem !== null && (
          <p className="region-error" role="alert">
            {problem}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="button button-primary"
            onClick={() => leaving !== null && void endIt(leaving)}
          >
            Sign out
          </button>
          <button
            type="button"
            className="button"
            data-autofocus=""
            onClick={() => setLeaving(null)}
          >
            Keep signed in
          </button>
        </div>
      </Dialog>
    </div>
  )
}

function RenameForm({
  device,
  onDone,
}: {
  device: DeviceOut
  onDone: (renamed: DeviceOut | null) => void
}) {
  const [name, setName] = useState(device.name)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const id = useId()
  const box = useRef<HTMLInputElement>(null)
  // The box opens ready to type in, with the old name selected.
  useEffect(() => box.current?.select(), [])

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault()
    setBusy(true)
    setProblem(null)
    try {
      onDone(
        await api<DeviceOut>(`/v1/devices/${encodeURIComponent(device.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ name }),
        }),
      )
    } catch (error) {
      setProblem((error as Error).message)
      setBusy(false)
    }
  }

  return (
    <form className="device-rename" onSubmit={save}>
      <label htmlFor={id}>Name of this device</label>
      <input
        id={id}
        ref={box}
        className="prompt"
        value={name}
        maxLength={60}
        required
        autoComplete="off"
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && onDone(null)}
      />
      {problem !== null && (
        <p className="device-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          Save name
        </button>
        <button type="button" className="button" onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </form>
  )
}
