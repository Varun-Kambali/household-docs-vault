import { flushSync } from 'react-dom'

import { useTheme } from '../common/theme.ts'

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

// The sun turns into the moon. Where the browser can animate a page change (View Transitions), the
// new theme spreads from the button as a circle; elsewhere, and with reduced motion, it just switches.
export function ThemeSwitch() {
  const { theme, toggle } = useTheme()
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'

  function onClick(event: React.MouseEvent<HTMLButtonElement>): void {
    const root = document.documentElement
    if (typeof document.startViewTransition !== 'function' || reducedMotion()) {
      toggle()
      return
    }
    const box = event.currentTarget.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    const duration = Number.parseFloat(
      getComputedStyle(root).getPropertyValue('--dur-spread') || '480',
    )
    const transition = document.startViewTransition(() => flushSync(toggle))
    // A second click aborts the first transition and its `ready` rejects: nothing to do then.
    void transition.ready
      .then(() =>
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
          {
            duration,
            easing: getComputedStyle(root).getPropertyValue('--ease'),
            pseudoElement: '::view-transition-new(root)',
          },
        ),
      )
      .catch(() => undefined)
  }

  return (
    <button
      type="button"
      className="theme-switch"
      data-theme-now={theme}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <g className="sun-rays">
          <path d="M12 1.5v2.2M12 20.3v2.2M1.5 12h2.2M20.3 12h2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6" />
        </g>
        <circle className="sun-core" cx="12" cy="12" r="5" />
        <circle className="sun-bite" cx="12" cy="12" r="4.6" />
      </svg>
    </button>
  )
}
