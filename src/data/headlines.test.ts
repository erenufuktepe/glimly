import { headlinesBody, jsonResponse, routedFetch } from '@/test/fixtures'
import { HeadlineClient, parseHeadlines } from './headlines'

describe('parseHeadlines', () => {
  it('reads source, title, summary and the publish time, in order', () => {
    const headlines = parseHeadlines(headlinesBody())
    expect(headlines.map((item) => item.title)).toEqual(['Library opens late', 'Rain expected'])
    expect(headlines[0]).toEqual({
      title: 'Library opens late',
      summary: 'Library opens late summary',
      source: 'Daily Example',
      published: new Date('2026-11-30T12:00:00Z'),
    })
  })

  it('skips bad items and rejects a bad body', () => {
    const body = headlinesBody()
    body.items[0].published = 'yesterday'
    expect(parseHeadlines(body)).toHaveLength(1)
    expect(() => parseHeadlines({ items: 'nope' })).toThrow()
  })
})

describe('HeadlineClient', () => {
  it('reads /api/headlines', async () => {
    const client = new HeadlineClient(
      routedFetch([[(url) => url === '/api/headlines', () => jsonResponse(headlinesBody())]]),
    )
    await expect(client.headlines()).resolves.toHaveLength(2)
  })

  it('fails while the server has no config', async () => {
    const client = new HeadlineClient(
      routedFetch([[() => true, () => jsonResponse({ configError: 'location: Required' }, 503)]]),
    )
    await expect(client.headlines()).rejects.toThrow()
  })
})
