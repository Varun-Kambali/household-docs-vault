// A recording, played by the browser's own player. The sound stops when the person leaves.
import { useState } from 'react'

// A player taken off the screen can go on playing, so it is stopped as it goes.
function stopWhenGone(player: HTMLAudioElement | null) {
  return () => player?.pause()
}

export function Recording({ src, label }: { src: string; label: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (failed === src)
    return (
      <p className="region-empty">
        This recording cannot be played here. Download the original to listen to it.
      </p>
    )
  return (
    // What is said in it is written out by a later step; there are no captions to give yet.
    // oxlint-disable-next-line jsx-a11y/media-has-caption
    <audio
      key={src}
      ref={stopWhenGone}
      className="recording-player"
      controls
      preload="metadata"
      src={src}
      aria-label={label}
      onError={() => setFailed(src)}
    />
  )
}
