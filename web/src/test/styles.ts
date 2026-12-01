// Puts the app's stylesheets on the test page, so a test can read a computed style (jsdom applies
// the cascade, not layout). Values that use var() stay unresolved text, so a test asks about
// keywords such as `position`.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function loadStyles(): void {
  const dir = join(import.meta.dirname, '..', 'styles')
  const css = readdirSync(dir)
    .filter((name) => name.endsWith('.css'))
    .map((name) => readFileSync(join(dir, name), 'utf8'))
    .join('\n')
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
}
