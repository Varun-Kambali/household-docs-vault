import { useId } from 'react'

// Arca's mark: a safe door. A forest-green square, a paper dial with a red pointer, one pip per
// household colour and a folded corner. It is decoration (the word "Arca" always sits beside it).
// The pips use the lite person colours because the square is dark in both themes.
export function Mark({ size, animate }: { size: number; animate: boolean }) {
  const id = useId()
  return (
    <svg
      className="mark"
      width={size}
      height={Math.round((size * 124) / 120)}
      viewBox="0 0 120 124"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}-door`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="mark-stop-top" />
          <stop offset="1" className="mark-stop-bottom" />
        </linearGradient>
        <linearGradient id={`${id}-fold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" className="mark-stop-fold-top" />
          <stop offset="1" className="mark-stop-fold-bottom" />
        </linearGradient>
      </defs>
      <rect x="4" y="6" width="112" height="112" rx="22" fill={`url(#${id}-door)`} />
      <g className={animate ? 'mark-dial mark-turn' : 'mark-dial'}>
        <circle className="mark-face" cx="60" cy="62" r="27" />
        <circle className="mark-hub" cx="60" cy="62" r="10" />
        <path className="mark-pointer" d="M60 62V43" strokeWidth="5" strokeLinecap="round" />
      </g>
      <circle className="mark-pip-1" cx="60" cy="27" r="5" />
      <circle className="mark-pip-2" cx="95" cy="62" r="5" />
      <circle className="mark-pip-3" cx="60" cy="97" r="5" />
      <circle className="mark-pip-4" cx="25" cy="62" r="5" />
      <path d="M90 6l26 26H96a6 6 0 0 1-6-6z" fill={`url(#${id}-fold)`} />
    </svg>
  )
}
