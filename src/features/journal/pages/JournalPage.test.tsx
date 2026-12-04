import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter, Route, Routes } from 'react-router'
import { configureApi } from '@/shared/api/client'
import { createHttpClient } from '@/shared/api/http'
import { JournalPage } from './JournalPage'

const origin = window.location.origin
const server = setupServer()

const journal = {
  id: 'j1',
  order_id: 'o1',
  species: 'Basil',
  planted_on: '2026-11-01',
  created_at: '2026-11-01T10:00:00Z',
  checkpoints: [],
}
const update = (id: string, createdAt: string) => ({
  id,
  journal_id: 'j1',
  created_at: createdAt,
  last_watered_on: null,
  diagnosis: null,
  escalation: null,
})

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' })
  configureApi(createHttpClient({ getToken: () => 'token', onUnauthorized: () => undefined }))
})
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

function renderPage() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={['/journals/j1']}>
        <Routes>
          <Route path="/journals/:journalId" element={<JournalPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('JournalPage', () => {
  it('shows the newest updates and loads earlier ones on request', async () => {
    server.use(
      http.get(`${origin}/v1/journals/j1`, () => HttpResponse.json(journal)),
      http.get(`${origin}/v1/journals/j1/updates`, ({ request }) =>
        new URL(request.url).searchParams.get('cursor')
          ? HttpResponse.json({
              items: [update('u1', '2026-11-02T10:00:00Z')],
              next_cursor: null,
            })
          : HttpResponse.json({
              items: [update('u2', '2026-11-19T10:00:00Z')],
              next_cursor: 'page-2',
            }),
      ),
    )
    renderPage()

    expect(await screen.findAllByRole('link', { name: /Update from/ })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Load earlier updates' }))

    expect(await screen.findAllByRole('link', { name: /Update from/ })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Load earlier updates' })).not.toBeInTheDocument()
  })

  it('has no button when the feed is on one page', async () => {
    server.use(
      http.get(`${origin}/v1/journals/j1`, () => HttpResponse.json(journal)),
      http.get(`${origin}/v1/journals/j1/updates`, () =>
        HttpResponse.json({ items: [update('u1', '2026-11-19T10:00:00Z')], next_cursor: null }),
      ),
    )
    renderPage()

    await screen.findByRole('link', { name: /Update from/ })
    expect(screen.queryByRole('button', { name: 'Load earlier updates' })).not.toBeInTheDocument()
  })
})
