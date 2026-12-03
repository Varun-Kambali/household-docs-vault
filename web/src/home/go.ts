// A link that moves inside the page. A click with a modifier key, or with another button, is left
// to the browser, so "open in a new tab" still works.
import type { MouseEvent } from 'react'

import { navigate } from '../app/location.ts'

export function isPlainClick(event: MouseEvent): boolean {
  return !(event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
}

export function go(href: string) {
  return (event: MouseEvent<HTMLAnchorElement>): void => {
    if (!isPlainClick(event)) return
    event.preventDefault()
    navigate(href)
  }
}
