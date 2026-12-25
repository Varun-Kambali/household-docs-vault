// Playing what was heard: a button for the seconds of a clip, with its words beside it.
import { useContext } from 'react'

import type { ClipOut } from '../api/types.ts'
import { PlayerContext } from './player.ts'
import { playWords, SAY } from './words.ts'

export function PlayButton({
  id,
  start,
  end,
  describedBy,
}: {
  id: string
  start: number
  end: number
  describedBy?: string
}) {
  const { playing, toggle } = useContext(PlayerContext)
  const on = playing === id
  return (
    <button
      type="button"
      className="b s visit-play"
      aria-describedby={describedBy}
      onClick={() => toggle(id, start, end)}
    >
      <svg viewBox="0 0 24 24" className="ic" aria-hidden="true">
        {on ? <path d="M7 7h10v10H7z" /> : <path d="m7 4 13 8-13 8z" />}
      </svg>
      {on ? SAY.stop : playWords(end - start)}
    </button>
  )
}

export function Clips({ owner, clips }: { owner: string; clips: ClipOut[] }) {
  return (
    <ul className="visit-clips">
      {clips.map((clip) => {
        const id = `${owner}:${clip.number}`
        return (
          <li key={clip.number} className="visit-clip">
            <PlayButton id={id} start={clip.start} end={clip.end} describedBy={id} />
            <p id={id}>
              <q>{clip.words}</q>
              {!clip.heard && <span className="visit-unsure">{SAY.notSureSaid}</span>}
            </p>
          </li>
        )
      })}
    </ul>
  )
}
