/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'app.css'), 'utf8')

test('the show-password toggle sits inside the field, so the field keeps the whole row', () => {
  expect(css).toMatch(
    /\.password-box \.button\.password-shown \{[^}]*position: absolute;[^}]*width: var\(--hit-target\)/,
  )
  expect(css).toMatch(/\.password-box \.prompt \{\s*padding-inline-end: var\(--hit-target\)/)
})
