/// <reference types="node" />
// The motion promise of every stylesheet: a transition moves transform or opacity and nothing else
// (Ruling 38). Colour and shadow changes happen at once; they never glide.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const dir = import.meta.dirname
const sheets = readdirSync(dir).filter((name) => name.endsWith('.css'))

// Splits on commas that sit outside parentheses, so `var(--a, 1)` stays whole.
function splitList(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '(') depth++
    else if (list[i] === ')') depth--
    else if (list[i] === ',' && depth === 0) {
      parts.push(list.slice(start, i))
      start = i + 1
    }
  }
  parts.push(list.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

// Every property a `transition` or `transition-property` declaration names, with its file.
// `visibility` is allowed only as a 0s step: it animates nothing, it only holds a closing sheet
// visible until its slide has finished.
function namedProperties(file: string): string[] {
  const css = readFileSync(join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const named: string[] = []
  for (const match of css.matchAll(/(?<![\w-])(transition(?:-property)?)\s*:\s*([^;}]+)/g)) {
    for (const item of splitList(match[2])) {
      const words = item.split(/\s+/)
      if (match[1] === 'transition-property') named.push(words[0])
      else if (words[0] === 'visibility' && words[1] === '0s') continue
      else named.push(words[0])
    }
  }
  return named
}

test.each(sheets)('%s transitions only transform and opacity', (file) => {
  const stray = namedProperties(file).filter(
    (name) => !['transform', 'opacity', 'none'].includes(name),
  )
  expect(stray).toEqual([])
})
