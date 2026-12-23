import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { Recording } from '../common/Recording.tsx'
import { waitingItem, stubApi } from '../test/api.ts'
import { loadStyles } from '../test/styles.ts'
import { NeedsALook } from '../inbox/NeedsALook.tsx'
import { PageViewer } from './PageViewer.tsx'

const DOC = {
  id: 'doc-visit',
  doc_type: 'visit_recording',
  owner: 'p1',
  linked_people: [],
  area: 'medical',
  rel_path: 'Ravi Rao/Medical/Recordings/2026-11-18 Visit recording.m4a',
  drive_path: '',
  doc_date: '2026-11-18',
  date_source: 'document',
  description: 'Visit recording',
  fields: { patient: 'Ravi Rao', date: '2026-11-18' },
  field_kinds: { patient: 'text', date: 'date' },
  field_lines: {},
  page_count: 0,
  has_secret: false,
  locked: null,
  changing_to: null,
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

afterEach(() => vi.restoreAllMocks())

function serve() {
  stubApi((call) => {
    if (call.path === '/v1/documents/doc-visit') return { body: DOC }
    if (call.path === '/v1/people')
      return {
        body: [
          { id: 'p1', name: 'Ravi Rao' },
          { id: 'p2', name: 'Kavita Rao' },
        ],
      }
    if (call.path.endsWith('/notes')) return { body: { paper: '', login: '' } }
    return undefined
  })
}

test('a recording has a player and its details, and no pages', async () => {
  serve()
  render(<PageViewer id="doc-visit" page={1} lines={null} />)
  const player = await screen.findByLabelText('Visit recording')
  expect(player.tagName).toBe('AUDIO')
  expect(player).toHaveAttribute('src', '/v1/documents/doc-visit/file')
  expect(player).toHaveAttribute('preload', 'metadata')
  expect(player).toHaveAttribute('controls')
  expect(screen.queryByRole('img')).not.toBeInTheDocument()
  expect(screen.queryByText(/Page 1 of|1 page/)).not.toBeInTheDocument()
  expect(screen.queryByRole('radiogroup', { name: 'Page size' })).not.toBeInTheDocument()
  expect(screen.queryByRole('group', { name: 'Zoom' })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Download original' })).toBeInTheDocument()
})

test('only the person of a recording can be changed, and never to Home', async () => {
  serve()
  const user = userEvent.setup()
  render(<PageViewer id="doc-visit" page={1} lines={null} />)
  await user.click(await screen.findByRole('button', { name: 'Change person' }))
  const whose = await screen.findByRole('combobox', { name: 'Whose visit?' })
  expect(screen.getAllByRole('combobox')).toHaveLength(1)
  expect([...whose.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
    'Ravi Rao',
    'Kavita Rao',
  ])
})

test('the sound stops when the person leaves, and a file that will not play says so', () => {
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const view = render(<Recording src="/a" label="Visit recording" />)
  view.unmount()
  expect(pause).toHaveBeenCalled()
  render(<Recording src="/b" label="Visit recording" />)
  fireEvent.error(screen.getByLabelText('Visit recording'))
  expect(screen.getByText(/cannot be played here/)).toBeInTheDocument()
})

test('a recording waiting for its person can be listened to', () => {
  stubApi(() => undefined)
  const item = waitingItem({ name: 'visit.m4a', paper: null, recording: true })
  render(
    <NeedsALook
      items={[item]}
      marks={new Map()}
      focus={null}
      onAnswered={() => {}}
      onChanged={() => {}}
    />,
  )
  expect(screen.getByLabelText('visit.m4a')).toHaveAttribute('src', `/v1/items/${item.id}/file`)
  expect(screen.queryByRole('img', { name: /First page/ })).not.toBeInTheDocument()
})

test("a recording's page asks neither where the paper is nor where the login is", async () => {
  serve()
  render(<PageViewer id="doc-visit" page={1} lines={null} />)
  await screen.findByLabelText('Visit recording')
  // The notes arrive after the paper, so give them the time they would take.
  await expect(screen.findByText('Where the paper is', {}, { timeout: 500 })).rejects.toThrow(
    'Unable to find',
  )
  expect(screen.queryByText('Where the login is')).not.toBeInTheDocument()
})

test('the player is tall enough to tap', () => {
  loadStyles()
  render(<Recording src="/a" label="Visit recording" />)
  expect(getComputedStyle(screen.getByLabelText('Visit recording')).minHeight).toBe(
    'var(--hit-target)',
  )
})
