// The page has one <audio>; a clip plays its own seconds of it and stops.
import { createContext, useCallback, useEffect, useRef, useState } from 'react'

export type Player = {
  playing: string | null
  toggle: (id: string, start: number, end: number) => void
}

export const PlayerContext = createContext<Player>({ playing: null, toggle: () => undefined })
export const PlayerProvider = PlayerContext.Provider

export function useClipPlayer() {
  const audio = useRef<HTMLAudioElement>(null)
  const span = useRef<{ start: number; end: number } | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  const stop = useCallback(() => {
    span.current = null
    audio.current?.pause()
    setPlaying(null)
  }, [])

  const toggle = useCallback(
    (id: string, start: number, end: number) => {
      const player = audio.current
      if (player === null) return
      const again = playing === id
      stop()
      if (again) return
      // Any other sound on the page (the whole recording's own player) stops too.
      for (const other of document.querySelectorAll('audio')) if (other !== player) other.pause()
      span.current = { start, end }
      setFailed(false)
      setPlaying(id)
      // Both inside the tap, or a phone does not let it play.
      player.currentTime = start
      void player.play()?.catch((error: unknown) => {
        if ((error as Error).name === 'AbortError') return
        setFailed(true)
        stop()
      })
    },
    [playing, stop],
  )

  // `timeupdate` comes about four times a second, so a timer watches the end as well.
  const check = useCallback(() => {
    const player = audio.current
    if (player !== null && span.current !== null && player.currentTime >= span.current.end) stop()
  }, [stop])
  useEffect(() => {
    if (playing === null) return
    const timer = setInterval(check, 50)
    return () => clearInterval(timer)
  }, [playing, check])

  useEffect(() => {
    // The page put away: every sound on it stops, the whole recording's own player too.
    const hidden = (): void => {
      if (document.visibilityState !== 'hidden') return
      stop()
      for (const sound of document.querySelectorAll('audio')) sound.pause()
    }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', stop)
    const player = audio.current
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', stop)
      player?.pause()
    }
  }, [stop])

  const events = {
    onTimeUpdate: check,
    // Some phones lose the place asked for before the recording's length is known.
    onLoadedMetadata: () => {
      const player = audio.current
      if (player !== null && span.current !== null && player.currentTime < span.current.start - 0.5)
        player.currentTime = span.current.start
    },
    // Stopped from outside (a call, the lock screen). A late event of the last clip is left alone.
    onPause: () => {
      if (audio.current?.paused === true) setPlaying(null)
    },
    onEnded: stop,
    onError: () => {
      if (span.current === null) return
      setFailed(true)
      stop()
    },
  }
  return { audio, events, player: { playing, toggle }, stop, failed }
}
