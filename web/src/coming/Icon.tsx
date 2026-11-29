// The two Lucide icons the status words use (design-system pages/coming-up.md, Status words),
// drawn inline so the app loads nothing from outside. Each sits beside its words; the icon itself
// is hidden from a screen reader.
export function StatusIcon({ name }: { name: 'circle-x' | 'clock' }) {
  return (
    <svg
      className="status-icon"
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      {name === 'circle-x' ? (
        <>
          <path d="m15 9-6 6" />
          <path d="m9 9 6 6" />
        </>
      ) : (
        <path d="M12 6v6l4 2" />
      )}
    </svg>
  )
}
