// Playing what was heard: a button for the seconds of a clip, with its words beside it. A row
// can have a dozen of them: those that matter stand first, the others folded under one button.
import { useContext } from 'react'

import type { ClipOut } from '../api/types.ts'
import { unfold, useUnfolded } from './held.ts'
import { PlayerContext } from './player.ts'
import { moreLines, playWords, SAY } from './words.ts'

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

function List({ owner, clips }: { owner: string; clips: ClipOut[] }) {
  return (
    <ul className="visit-clips">
      {clips.map((clip) => {
        const id = clipId(owner, clip)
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

const clipId = (owner: string, { number }: ClipOut): string => `${owner}:${number}`

export function Clips({
  visit,
  owner,
  clips,
  doubt = false,
  most,
}: {
  visit: string
  owner: string
  clips: ClipOut[]
  doubt?: boolean // Arca doubts what it heard, maybe because of one that is folded
  most?: number // so many of the first ones; else those that matter for the row
}) {
  const { playing, toggle } = useContext(PlayerContext)
  const isOpen = useUnfolded(visit, owner)
  const first = most === undefined ? clips.filter((c) => c.main) : clips.slice(0, most)
  const rest = clips.filter((c) => !first.includes(c))
  if (first.length === 0 || rest.length === 0) return <List owner={owner} clips={clips} />
  const turn = (): void => {
    // Nobody hears a line whose button is out of sight.
    const heard = isOpen && rest.find((c) => clipId(owner, c) === playing)
    if (heard) toggle(clipId(owner, heard), heard.start, heard.end)
    unfold(visit, owner, !isOpen)
  }
  return (
    <>
      <List owner={owner} clips={first} />
      <div className="visit-more">
        <button
          type="button"
          className="visit-link"
          aria-expanded={isOpen}
          aria-describedby={doubt ? `${owner}-doubt` : undefined}
          onClick={turn}
        >
          {isOpen ? SAY.fewerLines : moreLines(rest.length)}
        </button>
        {doubt && (
          <p id={`${owner}-doubt`} className="visit-timing">
            {SAY.doubtMayBe}
          </p>
        )}
      </div>
      {isOpen && <List owner={owner} clips={rest} />}
    </>
  )
}
