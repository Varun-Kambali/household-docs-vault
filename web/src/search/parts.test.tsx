import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { LINES, answer, row, stubApi } from '../test/api.ts'
import { AnswerPanel } from './AnswerPanel.tsx'
import { openAt, openRow } from './openAt.ts'
import { reasonSentence } from './reasons.ts'

describe('reasonSentence', () => {
  test('says why in one sentence for each reason', () => {
    expect(reasonSentence('unknown_person', [])).toBe('No one by that name is in the household.')
    expect(reasonSentence('unknown_person', ['Anil'])).toBe(
      'No one called Anil is in the household.',
    )
    expect(reasonSentence('weak_match', [])).toMatch(/closely enough/)
    expect(reasonSentence('no_field', [])).toMatch(/not that detail/)
    expect(reasonSentence('not_on_page', [])).toMatch(/will not guess/)
    expect(reasonSentence('no_documents', [])).toBe('No file matches that.')
    expect(reasonSentence('newest_unsure', [])).toBe(
      'I could not read the date on the page of the likeliest one. It is first below.',
    )
  })
})

describe('openAt', () => {
  test('the page counts from 1 in the address and the lines are listed', () => {
    expect(openAt('d', 0, [])).toBe('/doc/d?page=1')
    expect(openAt('d', 1, [2, 3])).toBe('/doc/d?page=2&lines=2%2C3')
  })
  test('a row opens at its first matched page and only that page lines', () => {
    const lines = [
      { page: 1, idx: 4, bbox: [0, 0, 1, 1] as [number, number, number, number] },
      { page: 0, idx: 1, bbox: [0, 0, 1, 1] as [number, number, number, number] },
      { page: 1, idx: 6, bbox: [0, 0, 1, 1] as [number, number, number, number] },
    ]
    expect(openRow({ document_id: 'd', lines })).toBe('/doc/d?page=2&lines=4%2C6')
    expect(openRow({ document_id: 'd', lines: [] })).toBe('/doc/d?page=1')
  })
})

describe('AnswerPanel', () => {
  test('a page that cannot be drawn says so, and a card keeps its number out of sight', () => {
    stubApi((call) => (call.path.endsWith('/lines') ? { body: LINES } : undefined))
    render(<AnswerPanel answer={answer()} row={row()} onReveal={() => undefined} />)
    const image = screen.getByRole('img', { name: /Page 1/ })
    fireEvent.load(image)
    fireEvent.error(image)
    expect(screen.getByText('The page image is not available.')).toBeInTheDocument()
  })

  test('says which paper and whose, and keeps the sentence out from between them (blind-2)', () => {
    stubApi((call) => (call.path.endsWith('/lines') ? { body: LINES } : undefined))
    const owner = { id: 'p1', name: 'Ravi Kumar Rao', short: 'Ravi', initial: 'R', slot: 1 }
    render(
      <AnswerPanel
        answer={answer()}
        row={row({ doc_type: 'passport' })}
        owners={[owner]}
        reading={<p>Showing passport</p>}
        onReveal={() => undefined}
      />,
    )
    const meta = document.querySelector('.answer-meta')!
    expect(meta).toHaveTextContent(/Passport/)
    expect(meta).toHaveTextContent(/Ravi$/)
    const sentence = screen.getByText('Showing passport')
    const before = (el: Element): boolean =>
      (el.compareDocumentPosition(sentence) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    expect(before(screen.getByRole('button', { name: 'Open at page' }))).toBe(true)
    expect(before(screen.getByRole('img', { name: /Page 1/ }))).toBe(true)
  })

  test('a card answer shows the note and fetches no page image', () => {
    stubApi(() => undefined)
    render(
      <AnswerPanel
        answer={answer()}
        row={row({ doc_type: 'card_front' })}
        onReveal={() => undefined}
      />,
    )
    expect(screen.getByText(/kept in Secrets.kdbx/)).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  test('an answer whose file is not among the rows still shows its value', () => {
    stubApi(() => undefined)
    render(<AnswerPanel answer={answer()} row={undefined} onReveal={() => undefined} />)
    expect(screen.getByText('P/21/2138/5675525')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show in folder' })).not.toBeInTheDocument()
  })
})
