// The Lucide icons the status words use (design-system pages/coming-up.md, Status words), drawn
// inline so the app loads nothing from outside. Each sits beside its words; the icon itself is
// hidden from a screen reader.
export type IconName =
  | 'circle-x'
  | 'clock'
  | 'circle-dashed'
  | 'circle-check'
  | 'circle-help'
  | 'user-round-x'
  | 'refresh-ccw'

function Shapes({ name }: { name: IconName }) {
  switch (name) {
    case 'circle-x':
      return (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="m15 9-6 6" />
          <path d="m9 9 6 6" />
        </>
      )
    case 'clock':
      return (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </>
      )
    case 'circle-help':
      return (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
          <path d="M12 17h.01" />
        </>
      )
    case 'circle-check':
      return (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="m9 12 2 2 4-4" />
        </>
      )
    case 'circle-dashed':
      return (
        <>
          <path d="M10.1 2.182a10 10 0 0 1 3.8 0" />
          <path d="M13.9 21.818a10 10 0 0 1-3.8 0" />
          <path d="M17.609 3.721a10 10 0 0 1 2.69 2.7" />
          <path d="M2.182 13.9a10 10 0 0 1 0-3.8" />
          <path d="M20.279 17.609a10 10 0 0 1-2.7 2.69" />
          <path d="M21.818 10.1a10 10 0 0 1 0 3.8" />
          <path d="M3.721 6.391a10 10 0 0 1 2.7-2.69" />
          <path d="M6.391 20.279a10 10 0 0 1-2.69-2.7" />
        </>
      )
    case 'refresh-ccw':
      return (
        <>
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
          <path d="M8 16H3v5" />
        </>
      )
    case 'user-round-x':
      return (
        <>
          <path d="M2 21a8 8 0 0 1 11.873-7" />
          <circle cx="10" cy="8" r="5" />
          <path d="m17 17 5 5" />
          <path d="m22 17-5 5" />
        </>
      )
  }
}

export function StatusIcon({ name }: { name: IconName }) {
  return (
    <svg
      className="status-icon"
      aria-hidden="true"
      data-icon={name}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Shapes name={name} />
    </svg>
  )
}
