// Signed-in devices: every phone that has signed in with the household password, when it was last
// used, and a way to rename it or sign it out. This device is marked. The Mac needs no sign-in,
// so it never has a Sign out. Signing out another device asks first, because that phone then
// needs the password again; signing out this one is what the person just pressed.
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { api, isAbort } from '../api/client.ts'
import type {
  CalendarLinkCreatedOut,
  CalendarLinkOut,
  DeviceOut,
  EarlierLinkOut,
} from '../api/types.ts'
import { Dialog } from '../common/Dialog.tsx'
import { formatDate } from '../common/format.ts'
import { isAndroid, isApple } from '../common/platform.ts'
import { usePeopleList } from '../common/usePeopleList.ts'
import { formatClock, formatWhen } from '../inbox/steps.ts'
import { GoogleCalendarLine } from './GoogleCalendarLine.tsx'
import { Icon, type IconName } from './icons.tsx'
import { useReadAgainWhenBack } from './reach.ts'
import { Region } from './Region.tsx'
import { saidWhose, useSession } from './useSession.ts'
import { WhoseSheet } from './WhosePhone.tsx'

const DAY_MS = 86_400_000

function localDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
}

// "Last used today", "yesterday", or the day.
function lastUsedWords(iso: string, now: Date = new Date()): string {
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return 'Last used at a time that cannot be read'
  const ago = Math.round((localDay(now) - localDay(then)) / DAY_MS)
  // Two phones used today are told apart by the time.
  if (ago <= 0) return `Last used today, ${formatClock(iso)}`
  if (ago === 1) return 'Last used yesterday'
  const pad = (n: number): string => String(n).padStart(2, '0')
  const day = `${then.getFullYear()}-${pad(then.getMonth() + 1)}-${pad(then.getDate())}`
  return `Last used ${formatDate(day)}`
}

function deviceIcon(platform: string): IconName {
  return platform === 'android' || platform === 'iphone' || platform === 'ios' ? 'phone' : 'monitor'
}

function subscribeWindowMinutes(
  link: Pick<CalendarLinkOut, 'created_at' | 'rings_at'>,
): number | null {
  if (link.rings_at == null) return null
  const created = Date.parse(link.created_at)
  const rings = Date.parse(link.rings_at)
  if (Number.isNaN(created) || Number.isNaN(rings)) return null
  const minutes = Math.round((rings - created) / 60_000)
  return minutes > 0 ? minutes : null
}

// The address as a subscribe link, where one opens a calendar app. iPhone Calendar opens webcal:
// links with the address filled in; ICSx5 on Android reads webcal: as plain http, which the tailnet
// port does not answer, so it gets webcals:, which it reads as https. Elsewhere there is only Copy.
function subscribeLink(url: string): { href: string; label: string } | null {
  if (!url.startsWith('https:')) return null
  if (isApple()) return { href: url.replace(/^https:/, 'webcal:'), label: 'Add to Calendar' }
  if (isAndroid()) return { href: url.replace(/^https:/, 'webcals:'), label: 'Add to ICSx⁵' }
  return null
}

// The longest delay setTimeout keeps; a longer one would fire at once.
const LONGEST_WAIT_MS = 2_147_483_647

function cancelButtonLabel(link: Pick<CalendarLinkOut, 'kind' | 'created_at'>): string {
  const when = formatWhen(link.created_at)
  return link.kind === 'alarm-test'
    ? `Cancel link: alarm test, made ${when}`
    : `Cancel link: calendar, made ${when}`
}

// The Mac itself, which needs no session: it is never signed out and is nobody's phone. A laptop
// that signed in over the tailnet has an id of its own.
const THE_MAC = 'mac'

type Phase = { name: 'loading' } | { name: 'error'; text: string } | { name: 'ready' }
type CreatedLink = { deviceId: string; url: string; link: CalendarLinkOut }
type CancelTarget = {
  tokenHash: string
  deviceName: string
  fromEarlier: boolean
  deviceId?: string
}

export function Devices() {
  const { signOut, kind: sessionKind } = useSession()
  const { people, error: peopleError } = usePeopleList()
  // The rows wait for the names: a line that came later would move the buttons under a finger.
  const named = people !== null || peopleError !== null
  // The device whose person is being said. A phone says it for itself, the Mac for any phone.
  const [saying, setSaying] = useState<DeviceOut | null>(null)
  const [phase, setPhase] = useState<Phase>({ name: 'loading' })
  const [devices, setDevices] = useState<DeviceOut[]>([])
  const [earlier, setEarlier] = useState<EarlierLinkOut[]>([])
  const [renaming, setRenaming] = useState<string | null>(null)
  const [leaving, setLeaving] = useState<DeviceOut | null>(null)
  const [cancellingTarget, setCancellingTarget] = useState<CancelTarget | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // This device's own sign-out has no dialog to say it failed in, so its row does.
  const [stillIn, setStillIn] = useState<string | null>(null)
  const [making, setMaking] = useState<'feed' | 'alarm-test' | null>(null)
  const [cancelling, setCancelling] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState<string | null>(null)
  const signingOutRef = useRef(false)
  const [loadRound, setLoadRound] = useState(0)
  const [created, setCreated] = useState<CreatedLink | null>(null)
  const [copyError, setCopyError] = useState<string | null>(null)
  const [statusNote, setStatusNote] = useState('')
  // Shown beside Copy for the eye; the status line above announces it.
  const [copiedShown, setCopiedShown] = useState(false)
  // The button that opened a confirm dialog, so focus goes back to it on iPhone Safari too.
  const dialogOpener = useRef<HTMLElement | null>(null)
  const [cancelFocus, setCancelFocus] = useState<{
    seq: number
    target: 'make' | 'earlier'
  } | null>(null)
  const back = useRef<string | null>(null)
  const handledCancelSeq = useRef(0)
  const addressBlockRef = useRef<HTMLDivElement>(null)
  const makeCalButtonRef = useRef<HTMLButtonElement>(null)
  const earlierHeadingRef = useRef<HTMLHeadingElement>(null)
  const devicesHeadingRef = useRef<HTMLHeadingElement>(null)

  const reload = useCallback(() => {
    setProblem(null)
    setLoadRound((n) => n + 1)
  }, [])
  useReadAgainWhenBack(phase.name === 'error' ? phase.text : null, reload)

  useEffect(() => {
    const controller = new AbortController()
    let failed = false
    const devicesReq = api<DeviceOut[]>('/v1/devices', { signal: controller.signal })
    const earlierReq = api<EarlierLinkOut[]>('/v1/calendar-links/earlier', {
      signal: controller.signal,
    }).catch((error: unknown) => {
      if (!isAbort(error) && !failed) setProblem((error as Error).message)
      return null
    })
    devicesReq
      .then(async (list) => {
        const oldLinks = await earlierReq
        if (oldLinks !== null) {
          setEarlier(oldLinks)
          setProblem(null)
        }
        setDevices(list)
        setPhase({ name: 'ready' })
      })
      .catch((error: unknown) => {
        if (isAbort(error)) return
        failed = true
        setProblem(null)
        setPhase({ name: 'error', text: (error as Error).message })
      })
    return () => controller.abort()
    // `loadRound` only asks for another read when the Mac is back.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [loadRound])

  // After a rename ends, the keyboard returns to that device's Rename button.
  useEffect(() => {
    if (renaming === null && back.current !== null) {
      document.getElementById(`rename-${back.current}`)?.focus()
      back.current = null
    }
  }, [renaming])

  // Move focus to the once-only address block when a link is newly made.
  useEffect(() => {
    if (created !== null) addressBlockRef.current?.focus()
  }, [created])

  // Move focus cleanly when a Cancel removes a focused link row (after Dialog cleanup if open).
  useEffect(() => {
    if (cancellingTarget !== null || cancelFocus === null) return
    if (handledCancelSeq.current === cancelFocus.seq) return
    handledCancelSeq.current = cancelFocus.seq
    if (cancelFocus.target === 'earlier') {
      ;(earlierHeadingRef.current ?? makeCalButtonRef.current ?? devicesHeadingRef.current)?.focus()
    } else {
      ;(makeCalButtonRef.current ?? devicesHeadingRef.current)?.focus()
    }
  }, [cancellingTarget, cancelFocus])

  const nameOf = (id: string | null | undefined): string | null =>
    people?.find((p) => p.id === id)?.name ?? null
  const maySay = (device: DeviceOut): boolean =>
    device.id !== THE_MAC &&
    (device.this_device || sessionKind === 'mac') &&
    people !== null &&
    people.length > 0

  function said(device: DeviceOut): void {
    // The answer is the device itself; its lists stay as this screen has them.
    setDevices((list) =>
      list.map((d) => (d.id === device.id ? { ...d, person: device.person } : d)),
    )
    if (sessionKind !== 'mac' && device.this_device) saidWhose(device)
    setStatusNote(`${device.name} is now ${nameOf(device.person) ?? 'someone else'}'s phone.`)
  }

  async function endIt(device: DeviceOut): Promise<void> {
    if (signingOutRef.current) return
    signingOutRef.current = true
    setSigningOut(device.id)
    setProblem(null)
    setStillIn(null)
    try {
      if (device.this_device) {
        try {
          await signOut()
        } catch (error) {
          setStillIn(`Still signed in. ${(error as Error).message}`)
        }
        return
      }
      try {
        await api<void>(`/v1/devices/${encodeURIComponent(device.id)}`, { method: 'DELETE' })
        setDevices((list) => list.filter((d) => d.id !== device.id))
        setLeaving(null)
      } catch (error) {
        setProblem((error as Error).message)
      }
    } finally {
      signingOutRef.current = false
      setSigningOut(null)
    }
  }

  async function makeLink(deviceId: string, kind: 'feed' | 'alarm-test'): Promise<void> {
    if (making !== null) return
    setProblem(null)
    setMaking(kind)
    setCopyError(null)
    try {
      const made = await api<CalendarLinkCreatedOut>('/v1/calendar-links', {
        method: 'POST',
        body: JSON.stringify({ kind }),
      })
      setCreated({ deviceId, url: made.url, link: made.link })
      setDevices((list) =>
        list.map((d) =>
          d.id === deviceId
            ? { ...d, calendar_links: [made.link, ...(d.calendar_links ?? [])] }
            : d,
        ),
      )
      setCopiedShown(false)
      setStatusNote(kind === 'alarm-test' ? 'Alarm test link made.' : 'Calendar link made.')
    } catch (error) {
      setProblem((error as Error).message)
    } finally {
      setMaking(null)
    }
  }

  async function performCancel(target: CancelTarget): Promise<void> {
    if (cancelling !== null) return
    setProblem(null)
    setCancelling(target.tokenHash)
    try {
      await api<void>(`/v1/calendar-links/${encodeURIComponent(target.tokenHash)}`, {
        method: 'DELETE',
      })
      setCancelFocus((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        target: target.fromEarlier ? 'earlier' : 'make',
      }))
      if (target.fromEarlier) {
        setEarlier((list) => list.filter((l) => l.token_hash !== target.tokenHash))
      } else {
        setDevices((list) =>
          list.map((d) =>
            d.id === target.deviceId
              ? {
                  ...d,
                  calendar_links: (d.calendar_links ?? []).filter(
                    (l) => l.token_hash !== target.tokenHash,
                  ),
                }
              : d,
          ),
        )
        setCreated((current) => (current?.link.token_hash === target.tokenHash ? null : current))
      }
      setCancellingTarget(null)
      setStatusNote('Link cancelled.')
    } catch (error) {
      setProblem((error as Error).message)
    } finally {
      setCancelling(null)
    }
  }

  async function copyUrl(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url)
      setCopyError(null)
      setCopiedShown(true)
      setStatusNote('Copied')
    } catch {
      setCopyError('Could not copy. Select the address above instead.')
    }
  }

  const createdRingIso = created?.link.rings_at ?? null
  const createdLink = created !== null ? subscribeLink(created.url) : null
  // The ring time of an alarm test address once it has passed: subscribing then is too late.
  const [passedRing, setPassedRing] = useState<string | null>(null)
  useEffect(() => {
    if (createdRingIso === null) return
    const ringsAt = Date.parse(createdRingIso)
    if (!Number.isFinite(ringsAt)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = (): void => {
      const left = ringsAt - Date.now()
      if (left > 0) {
        timer = setTimeout(check, Math.min(left, LONGEST_WAIT_MS))
        return
      }
      setPassedRing(createdRingIso)
      setStatusNote('The alarm test time has passed.')
    }
    check()
    return () => clearTimeout(timer)
  }, [createdRingIso])
  const createdWindowMinutes = created !== null ? subscribeWindowMinutes(created.link) : null

  return (
    <div className="devices">
      <h1 tabIndex={-1}>Signed-in devices</h1>
      <p className="devices-lead">
        A phone stays signed in for 30 days. Sign one out and it needs the household password again.
      </p>
      <output className="devices-status" aria-live="polite">
        {statusNote}
      </output>
      <GoogleCalendarLine />
      <Region
        state={
          phase.name !== 'ready'
            ? phase.name
            : !named
              ? 'loading'
              : devices.length === 0
                ? 'empty'
                : 'full'
        }
        empty="No phone is signed in."
        what="devices"
        error={phase.name === 'error' ? phase.text : undefined}
      >
        <section className="group devices-sheet" aria-labelledby="devices-sheet-title">
          <div className="group-head">
            <span className="group-tile" aria-hidden="true">
              <Icon name="phone" />
            </span>
            <h2 id="devices-sheet-title" ref={devicesHeadingRef} tabIndex={-1}>
              Signed-in devices
            </h2>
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
                      {device.id !== THE_MAC && people !== null && people.length > 0 && (
                        <div className="device-whose">
                          {nameOf(device.person) === null
                            ? 'Has not said whose it is'
                            : `${nameOf(device.person)}'s phone`}
                        </div>
                      )}
                      <div className="device-meta">{lastUsedWords(device.last_used)}</div>
                      {((device.reveals ?? []).length > 0 ||
                        (device.calendar_links ?? []).length > 0) && (
                        <div className="device-lists">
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
                          {(device.calendar_links ?? []).length > 0 && (
                            <ul
                              className="device-links"
                              aria-label={`Calendar links on ${device.name}`}
                            >
                              {(device.calendar_links ?? []).map((link) => {
                                const ringIso = link.rings_at ?? null
                                return (
                                  <li key={link.token_hash} className="device-link">
                                    <span className="device-link-info">
                                      {link.kind === 'alarm-test'
                                        ? 'Alarm test link'
                                        : 'Calendar link'}
                                      , made{' '}
                                      <time dateTime={link.created_at}>
                                        {formatWhen(link.created_at)}
                                      </time>
                                      {ringIso !== null && (
                                        <>
                                          , rings at{' '}
                                          <time dateTime={ringIso}>{formatClock(ringIso)}</time>
                                        </>
                                      )}
                                      {link.expires_at != null && (
                                        <>
                                          , expires{' '}
                                          <time dateTime={link.expires_at}>
                                            {formatWhen(link.expires_at)}
                                          </time>
                                        </>
                                      )}
                                    </span>
                                    <button
                                      type="button"
                                      className="button"
                                      aria-label={cancelButtonLabel(link)}
                                      aria-disabled={cancelling !== null ? 'true' : undefined}
                                      onClick={(event) => {
                                        if (cancelling !== null) return
                                        dialogOpener.current = event.currentTarget
                                        const target: CancelTarget = {
                                          tokenHash: link.token_hash,
                                          deviceName: device.name,
                                          fromEarlier: false,
                                          deviceId: device.id,
                                        }
                                        if (device.this_device) void performCancel(target)
                                        else {
                                          setProblem(null)
                                          setCancellingTarget(target)
                                        }
                                      }}
                                    >
                                      Cancel link
                                    </button>
                                  </li>
                                )
                              })}
                            </ul>
                          )}
                        </div>
                      )}
                      {device.this_device && (
                        <div className="device-calendar">
                          {created !== null && created.deviceId === device.id && (
                            <div
                              ref={addressBlockRef}
                              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                              role="group"
                              tabIndex={-1}
                              aria-label="New calendar address"
                              className="device-link-once"
                            >
                              <div className="device-link-address-row">
                                <code className="device-link-url">{created.url}</code>
                                {createdLink !== null && (
                                  <a className="button" href={createdLink.href}>
                                    {createdLink.label}
                                  </a>
                                )}
                                <button
                                  type="button"
                                  className="button"
                                  onClick={() => void copyUrl(created.url)}
                                >
                                  Copy
                                </button>
                                {copiedShown && (
                                  <span className="device-link-copied" aria-hidden="true">
                                    Copied
                                  </span>
                                )}
                              </div>
                              {copyError !== null && (
                                <p className="device-problem" role="alert">
                                  {copyError}
                                </p>
                              )}
                              {createdRingIso !== null && passedRing === createdRingIso && (
                                <p className="device-link-ring">
                                  That time has passed. Make a new alarm test link to try again.
                                </p>
                              )}
                              {createdRingIso !== null && passedRing !== createdRingIso && (
                                <p className="device-link-ring">
                                  Rings at{' '}
                                  <time dateTime={createdRingIso}>
                                    {formatClock(createdRingIso)}
                                  </time>
                                  .
                                  {createdWindowMinutes !== null &&
                                    ` Subscribe within ${createdWindowMinutes} ${createdWindowMinutes === 1 ? 'minute' : 'minutes'}, or make a new link.`}
                                </p>
                              )}
                              {isApple() && (
                                <p className="device-link-note">
                                  In Calendar, tap Subscription Details and turn off Remove Alerts,
                                  or the reminders will not ring.
                                </p>
                              )}
                              <p className="device-link-note">
                                Shown once. Anyone who has this address and your Tailscale login can
                                read your reminders.
                              </p>
                            </div>
                          )}
                          <div className="device-link-actions">
                            <button
                              ref={makeCalButtonRef}
                              type="button"
                              className="button"
                              aria-disabled={making !== null ? 'true' : undefined}
                              onClick={() => void makeLink(device.id, 'feed')}
                            >
                              Make a calendar link
                            </button>
                            <button
                              type="button"
                              className="button"
                              aria-disabled={making !== null ? 'true' : undefined}
                              onClick={() => void makeLink(device.id, 'alarm-test')}
                            >
                              Make an alarm test link
                            </button>
                          </div>
                          <p className="device-link-note">
                            A calendar link puts your reminders in this device&apos;s calendar app.
                            An alarm test link rings once, soon after you make it, to check that the
                            alarms work.
                          </p>
                          {isAndroid() && (
                            <p className="device-link-note">
                              On Android, a calendar link needs one more app,{' '}
                              <a
                                href="https://f-droid.org/packages/at.bitfire.icsdroid/"
                                target="_blank"
                                rel="noreferrer"
                              >
                                ICSx⁵
                              </a>
                              . It is free on F-Droid.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="device-actions">
                      {maySay(device) && (
                        <button
                          type="button"
                          className="button"
                          aria-label={`Change whose it is: ${device.name}`}
                          onClick={(event) => {
                            dialogOpener.current = event.currentTarget
                            setSaying(device)
                          }}
                        >
                          Whose it is
                        </button>
                      )}
                      <button
                        id={`rename-${device.id}`}
                        type="button"
                        className="button"
                        aria-label={`Rename ${device.name}`}
                        onClick={() => setRenaming(device.id)}
                      >
                        Rename
                      </button>
                      {device.id !== THE_MAC && (
                        <button
                          type="button"
                          className="button button-danger"
                          aria-label={`Sign out ${device.name}`}
                          aria-disabled={signingOut !== null ? 'true' : undefined}
                          onClick={(event) => {
                            if (signingOutRef.current) return
                            dialogOpener.current = event.currentTarget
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
                    {device.this_device && stillIn !== null && (
                      <p className="device-problem" role="alert">
                        {stillIn}
                      </p>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      </Region>
      {phase.name === 'ready' && earlier.length > 0 && (
        <section className="group devices-earlier" aria-labelledby="devices-earlier-title">
          <div className="group-head">
            <span className="group-tile" aria-hidden="true">
              <Icon name="clock" />
            </span>
            <h2 id="devices-earlier-title" ref={earlierHeadingRef} tabIndex={-1}>
              Calendar links from earlier sign-ins
            </h2>
            <span className="group-count">{earlier.length}</span>
          </div>
          <p className="devices-earlier-lead">
            These calendars still update. Cancel one to stop it.
          </p>
          <ul className="group-rows device-list">
            {earlier.map((link) => {
              const ringIso = link.rings_at ?? null
              return (
                <li key={link.token_hash} className="device-earlier-row">
                  <span className="device-link-info">
                    {link.kind === 'alarm-test' ? 'Alarm test link' : 'Calendar link'} for{' '}
                    {link.device_name}, made{' '}
                    <time dateTime={link.created_at}>{formatWhen(link.created_at)}</time>
                    {ringIso !== null && (
                      <>
                        , rings at <time dateTime={ringIso}>{formatClock(ringIso)}</time>
                      </>
                    )}
                    {link.expires_at != null && (
                      <>
                        , expires{' '}
                        <time dateTime={link.expires_at}>{formatWhen(link.expires_at)}</time>
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    className="button"
                    aria-label={cancelButtonLabel(link)}
                    aria-disabled={cancelling !== null ? 'true' : undefined}
                    onClick={(event) => {
                      if (cancelling !== null) return
                      dialogOpener.current = event.currentTarget
                      setProblem(null)
                      setCancellingTarget({
                        tokenHash: link.token_hash,
                        deviceName: link.device_name,
                        fromEarlier: true,
                      })
                    }}
                  >
                    Cancel link
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {phase.name !== 'error' &&
        problem !== null &&
        leaving === null &&
        cancellingTarget === null && (
          <p className="region-error" role="alert">
            {problem}
          </p>
        )}
      <Dialog
        open={leaving !== null}
        title={leaving === null ? '' : `Sign out ${leaving.name}?`}
        onClose={() => {
          setProblem(null)
          setLeaving(null)
        }}
        opener={() => dialogOpener.current}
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
            aria-disabled={signingOut !== null ? 'true' : undefined}
            onClick={() => {
              if (leaving !== null && !signingOutRef.current) void endIt(leaving)
            }}
          >
            Sign out
          </button>
          <button
            type="button"
            className="button"
            data-autofocus=""
            onClick={() => {
              setProblem(null)
              setLeaving(null)
            }}
          >
            Keep signed in
          </button>
        </div>
      </Dialog>
      <Dialog
        open={cancellingTarget !== null}
        title={
          cancellingTarget === null ? '' : `Cancel ${cancellingTarget.deviceName}'s calendar link?`
        }
        onClose={() => {
          setProblem(null)
          setCancellingTarget(null)
        }}
        opener={() => dialogOpener.current}
      >
        <p>Its calendar stops updating. A new link would need subscribing again.</p>
        {problem !== null && (
          <p className="region-error" role="alert">
            {problem}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="button button-danger"
            aria-disabled={cancelling !== null ? 'true' : undefined}
            onClick={() => cancellingTarget !== null && void performCancel(cancellingTarget)}
          >
            Cancel link
          </button>
          <button
            type="button"
            className="button"
            data-autofocus=""
            onClick={() => {
              setProblem(null)
              setCancellingTarget(null)
            }}
          >
            Keep it
          </button>
        </div>
      </Dialog>
      {saying !== null && people !== null && (
        <WhoseSheet
          device={saying}
          people={people}
          open
          onClose={() => setSaying(null)}
          onSaid={said}
          opener={() => dialogOpener.current}
        />
      )}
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
