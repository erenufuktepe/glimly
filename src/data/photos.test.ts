import { jsonResponse, routedFetch } from '@/test/fixtures'
import { parseManifest, PhotoClient, PhotoDeck, type Photo } from './photos'

const photo = (id: string, orientation: 'portrait' | 'landscape', takenAt: string | null = null): Photo => ({
  id,
  src: `/photos/${id}.webp`,
  width: orientation === 'portrait' ? 1080 : 2560,
  height: orientation === 'portrait' ? 1440 : 1440,
  takenAt,
})

// Deterministic generator so shuffles are repeatable.
function seeded(seed = 7) {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
}

describe('parseManifest', () => {
  it('maps entries and skips broken ones', () => {
    const photos = parseManifest({
      photos: [
        { id: 'a', file: 'a.webp', width: 2560, height: 1440, taken_at: '2025-06-01T10:00:00' },
        { id: 'b' },
      ],
    })
    expect(photos).toEqual([
      { id: 'a', src: '/photos/a.webp', width: 2560, height: 1440, takenAt: '2025-06-01T10:00:00' },
    ])
  })

  it('rejects a manifest without photos', () => {
    expect(() => parseManifest({})).toThrow()
  })
})

describe('PhotoClient', () => {
  it('reads the manifest', async () => {
    const client = new PhotoClient(
      routedFetch([[(url) => url === '/api/photos', () => jsonResponse({ photos: [] })]]),
    )
    await expect(client.photos()).resolves.toEqual([])
  })
})

describe('PhotoDeck', () => {
  it('returns nothing for an empty library', () => {
    expect(new PhotoDeck([]).next()).toBeNull()
  })

  it('shows every photo once before repeating', () => {
    const photos = [
      photo('l1', 'landscape'),
      photo('l2', 'landscape'),
      photo('p1', 'portrait'),
      photo('p2', 'portrait'),
      photo('p3', 'portrait'),
    ]
    const deck = new PhotoDeck(photos, seeded())
    const firstRound: string[] = []
    while (firstRound.length < photos.length) firstRound.push(deck.next()!.id)
    expect([...firstRound].sort()).toEqual(['l1', 'l2', 'p1', 'p2', 'p3'])
  })

  it('shows one photo at a time, portraits included', () => {
    const deck = new PhotoDeck([photo('a', 'portrait')], seeded())
    expect(deck.next()).toEqual(photo('a', 'portrait'))
  })
})
