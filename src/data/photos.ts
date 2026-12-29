import { browserFetch, getJson, isFiniteNumber, isRecord, type Fetcher } from './http'

export interface Photo {
  id: string
  src: string
  width: number
  height: number
  takenAt: string | null
}

export const isPortrait = (photo: Photo) => photo.height > photo.width

export function parseManifest(body: unknown, base = '/photos/'): Photo[] {
  if (!isRecord(body) || !Array.isArray(body.photos)) throw new Error('photos: bad manifest')
  return body.photos.flatMap((raw: unknown): Photo[] => {
    if (
      !isRecord(raw) ||
      typeof raw.id !== 'string' ||
      typeof raw.file !== 'string' ||
      !isFiniteNumber(raw.width) ||
      !isFiniteNumber(raw.height)
    )
      return []
    return [
      {
        id: raw.id,
        src: `${base}${raw.file}`,
        width: raw.width,
        height: raw.height,
        takenAt: typeof raw.taken_at === 'string' ? raw.taken_at : null,
      },
    ]
  })
}

export class PhotoClient {
  constructor(
    private readonly fetcher: Fetcher = browserFetch,
    private readonly url = '/api/photos',
  ) {}

  async photos(): Promise<Photo[]> {
    return parseManifest(await getJson(this.fetcher, this.url, { cache: 'no-store' }))
  }
}

type Random = () => number

function shuffle<T>(items: T[], random: Random): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

/**
 * Shuffled photos, one at a time, with no repeats until every photo has been shown.
 * A portrait is shown over a blurred copy of itself on the landscape screen.
 */
export class PhotoDeck {
  private queue: Photo[] = []

  constructor(
    private readonly photos: Photo[],
    private readonly random: Random = Math.random,
  ) {}

  get size(): number {
    return this.photos.length
  }

  next(): Photo | null {
    if (this.photos.length === 0) return null
    if (this.queue.length === 0) this.queue = shuffle(this.photos, this.random)
    return this.queue.shift() ?? null
  }
}
