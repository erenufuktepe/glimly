import { browserFetch, getJson, isRecord, type Fetcher } from './http'

export interface Headline {
  title: string
  summary: string
  source: string
  published: Date
}

export function parseHeadlines(body: unknown): Headline[] {
  if (!isRecord(body) || !Array.isArray(body.items)) throw new Error('headlines: bad response')
  return body.items.flatMap((raw: unknown): Headline[] => {
    if (
      !isRecord(raw) ||
      typeof raw.title !== 'string' ||
      typeof raw.summary !== 'string' ||
      typeof raw.source !== 'string' ||
      typeof raw.published !== 'string'
    )
      return []
    const published = new Date(raw.published)
    if (Number.isNaN(published.getTime())) return []
    return [{ title: raw.title, summary: raw.summary, source: raw.source, published }]
  })
}

export class HeadlineClient {
  constructor(private readonly fetcher: Fetcher = browserFetch) {}

  async headlines(): Promise<Headline[]> {
    return parseHeadlines(await getJson(this.fetcher, '/api/headlines', { cache: 'no-store' }))
  }
}
