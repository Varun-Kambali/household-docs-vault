// The activity timeline: days newest first, opening a day loads its entries once until `version`
// changes. Older days are appended via more() using `before=<oldest day>`.
import { useCallback, useEffect, useRef, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { ActivityDayOut, ActivityDaysOut, ActivityOut } from '../api/types.ts'
import { useReadAgainWhenBack } from '../app/reach.ts'

export const DAYS_PAGE = 30
const MAX_DAYS_LIMIT = 90

export type DayEntries = {
  entries: ActivityOut[] | null
  error: string | null
  loading: boolean
}

type DayCacheEntry = DayEntries & { version: number }

export type ActivityState = {
  days: ActivityDayOut[] | null
  error: string | null
  hasMore: boolean
  openDays: ReadonlySet<string>
  dayEntries: ReadonlyMap<string, DayEntries>
  toggleDay: (day: string) => void
  more: () => void
}

export function useActivity(changed: number): ActivityState {
  // The Mac coming back after a failed read asks for everything again, as a change does. Both
  // numbers only grow, so their sum is a new version each time.
  const [round, setRound] = useState(0)
  const version = changed + round
  const reload = useCallback(() => setRound((n) => n + 1), [])
  const [days, setDays] = useState<ActivityDayOut[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openDays, setOpenDays] = useState<Set<string>>(() => new Set())
  const [dayMap, setDayMap] = useState<Map<string, DayCacheEntry>>(() => new Map())

  const initializedRef = useRef(false)
  const loadedCountRef = useRef(0)
  const versionRef = useRef(version)
  const cacheRef = useRef<Map<string, DayCacheEntry>>(new Map())
  const inflightRef = useRef<Map<string, AbortController>>(new Map())
  const daysRef = useRef<ActivityDayOut[] | null>(null)
  const moreInFlightRef = useRef(false)
  const moreControllerRef = useRef<AbortController | null>(null)

  useEffect(() => {
    loadedCountRef.current = days?.length ?? 0
    daysRef.current = days
  }, [days])

  useEffect(() => {
    versionRef.current = version
    const controller = new AbortController()
    const inflight = inflightRef.current
    const prefix = `${version}:`
    const limit = Math.min(MAX_DAYS_LIMIT, Math.max(DAYS_PAGE, loadedCountRef.current))
    api<ActivityDaysOut>(`/v1/activity/days?limit=${limit}`, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted || versionRef.current !== version) return
        const prev = daysRef.current
        const keepOlder = prev !== null && prev.length > MAX_DAYS_LIMIT && res.days.length > 0
        if (keepOlder) {
          const lastFresh = res.days[res.days.length - 1]!.day
          const older = prev.filter((d) => d.day < lastFresh)
          setDays([...res.days, ...older])
        } else {
          setDays(res.days)
          setHasMore(res.more)
        }
        setError(null)
        if (!initializedRef.current && res.days.length > 0) {
          initializedRef.current = true
          setOpenDays(new Set([res.days[0]!.day]))
        }
      })
      .catch((reason: unknown) => {
        if (isAbort(reason) || controller.signal.aborted || versionRef.current !== version) return
        setError((reason as Error).message)
      })
    return () => {
      controller.abort()
      moreControllerRef.current?.abort()
      moreControllerRef.current = null
      moreInFlightRef.current = false
      for (const [key, dayController] of inflight.entries()) {
        if (!key.startsWith(prefix)) continue
        dayController.abort()
        inflight.delete(key)
      }
    }
    // `version` triggers a re-read of the timeline and aborts prior day fetches.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [version])

  // Fetch entries for every open day that is not cached for the current `version`.
  useEffect(() => {
    for (const day of openDays) {
      const key = `${version}:${day}`
      if (inflightRef.current.has(key)) continue
      const cached = cacheRef.current.get(day)
      if (cached !== undefined && cached.version === version && cached.error === null) continue

      const controller = new AbortController()
      inflightRef.current.set(key, controller)
      const loadingEntry: DayCacheEntry = {
        version,
        entries: cached?.entries ?? null,
        error: null,
        loading: true,
      }
      cacheRef.current.set(day, loadingEntry)
      setDayMap(new Map(cacheRef.current))

      api<ActivityOut[]>(`/v1/activity?day=${encodeURIComponent(day)}`, {
        signal: controller.signal,
      })
        .then((entries) => {
          if (inflightRef.current.get(key) === controller) inflightRef.current.delete(key)
          if (controller.signal.aborted || versionRef.current !== version) return
          const current = cacheRef.current.get(day)
          if (current !== undefined && current.version > version) return
          const done: DayCacheEntry = { version, entries, error: null, loading: false }
          cacheRef.current.set(day, done)
          setDayMap(new Map(cacheRef.current))
        })
        .catch((reason: unknown) => {
          if (inflightRef.current.get(key) === controller) inflightRef.current.delete(key)
          if (isAbort(reason) || controller.signal.aborted || versionRef.current !== version) return
          const current = cacheRef.current.get(day)
          if (current !== undefined && current.version > version) return
          const failed: DayCacheEntry = {
            version,
            entries: null,
            error: (reason as Error).message,
            loading: false,
          }
          cacheRef.current.set(day, failed)
          setDayMap(new Map(cacheRef.current))
        })
    }
  }, [openDays, version])

  const toggleDay = useCallback((day: string) => {
    setOpenDays((prev) => {
      const next = new Set(prev)
      if (next.has(day)) next.delete(day)
      else next.add(day)
      return next
    })
  }, [])

  const more = useCallback(() => {
    if (moreInFlightRef.current) return
    const oldest = daysRef.current?.at(-1)?.day
    if (oldest === undefined) return
    const requestVersion = versionRef.current
    const controller = new AbortController()
    moreControllerRef.current = controller
    moreInFlightRef.current = true
    api<ActivityDaysOut>(
      `/v1/activity/days?before=${encodeURIComponent(oldest)}&limit=${DAYS_PAGE}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (controller.signal.aborted || versionRef.current !== requestVersion) return
        setDays((prev) => {
          if (prev === null) return res.days
          const seen = new Set(prev.map((d) => d.day))
          return [...prev, ...res.days.filter((d) => !seen.has(d.day))]
        })
        setHasMore(res.more)
        setError(null)
      })
      .catch((reason: unknown) => {
        if (isAbort(reason) || controller.signal.aborted || versionRef.current !== requestVersion) {
          return
        }
        setError((reason as Error).message)
      })
      .finally(() => {
        if (moreControllerRef.current === controller) {
          moreControllerRef.current = null
          moreInFlightRef.current = false
        }
      })
  }, [])

  const unread = error ?? [...dayMap.values()].find((day) => day.error !== null)?.error ?? null
  useReadAgainWhenBack(unread, reload)

  return {
    days,
    error,
    hasMore,
    openDays,
    dayEntries: dayMap,
    toggleDay,
    more,
  }
}
