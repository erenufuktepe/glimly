import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseFeed } from './parseFeed'

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8')

const rss = (...items: string[]) =>
  `<rss version="2.0"><channel><title>T</title>${items.join('')}</channel></rss>`

const item = (description: string) =>
  `<item><title>x</title><pubDate>Wed, 10 Mar 2027 08:00:00 GMT</pubDate><description><![CDATA[${description}]]></description></item>`

const summaryOf = (description: string) => parseFeed(rss(item(description))).items[0].summary

describe('parseFeed', () => {
  it('reads RSS 2.0, dropping items without a date', () => {
    expect(parseFeed(fixture('rss.xml'))).toEqual({
      source: 'Example Gazette',
      items: [
        {
          title: 'Library adds a “quiet” room',
          summary: 'The new room opens Monday. Entry is free & open to all.',
          source: 'Example Gazette',
          published: '2027-03-10T14:30:00.000Z',
          link: 'https://gazette.example.com/library',
          image: 'https://gazette.example.com/library.jpg',
        },
        {
          title: '2027',
          summary: 'Escaped markup',
          source: 'Example Gazette',
          published: '2027-03-09T12:00:00.000Z',
          link: null,
          image: 'https://gazette.example.com/year.png',
        },
      ],
    })
  })

  it('reads Atom', () => {
    expect(parseFeed(fixture('atom.xml'))).toEqual({
      source: 'Sample Weekly',
      items: [
        {
          title: 'Garden & orchard fair',
          summary: 'Bring seeds to swap. Café on site.',
          source: 'Sample Weekly',
          published: '2027-03-10T12:00:00.000Z',
          link: 'https://weekly.example.com/fair',
          image: null,
        },
        {
          title: 'Bridge repainted',
          summary: 'Now it is green.',
          source: 'Sample Weekly',
          published: '2027-03-09T17:00:00.000Z',
          link: 'https://weekly.example.com/bridge',
          image: null,
        },
      ],
    })
  })

  it('cuts a long summary at a word boundary', () => {
    const summary = summaryOf(`<p>${'<b>word</b> '.repeat(60)}</p>`)

    expect(summary).toBe(`${'word '.repeat(40).trim()}…`)
    expect(summary.length).toBeLessThanOrEqual(201)
  })

  it('keeps a summary of exactly 200 characters, and cuts one long word', () => {
    expect(summaryOf('a'.repeat(200))).toBe('a'.repeat(200))
    expect(summaryOf('a'.repeat(500))).toBe(`${'a'.repeat(200)}…`)
  })

  it('decodes named entities and leaves a bare less-than alone', () => {
    expect(summaryOf('Cr&egrave;me &ndash; 2 < 3 &bogus;<br/>done<!-- note -->')).toBe('Crème – 2 < 3 done')
  })

  it('reads a feed that ends in comments', () => {
    expect(parseFeed(`${rss(item('one'))}\n<!-- a --> <!-- b -->\n`).items).toHaveLength(1)
  })

  it('rejects junk after hundreds of trailing comments quickly', () => {
    const text = `${rss(item('one'))}${'<!---->'.repeat(500)}x`
    const started = performance.now()

    expect(() => parseFeed(text)).toThrow('not a feed')
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it.each(['<a ', '<!--', '<script ', '<style>', '<title type="xhtml">', '<title ', 'type="xhtml" '])(
    'stays fast on a description full of unclosed %s',
    (opener) => {
      const hostile = `Hello ${opener.repeat(100_000)}`
      const started = performance.now()

      expect(parseFeed(rss(item(hostile), item(hostile))).items[0].summary).toMatch(/^Hello/)
      expect(performance.now() - started).toBeLessThan(2000)
    },
  )

  it('leaves no half a tag where a long description is sliced', () => {
    expect(summaryOf(`Short <a href="${'x'.repeat(20_000)}">link</a>`)).toBe('Short')
  })

  it.each([
    ['an HTML error page', '<!DOCTYPE html><html><head><meta charset=utf-8></head><body></body></html>'],
    ['plain text', 'Service unavailable'],
    ['a feed cut off half-way', rss(item('one')).slice(0, -30)],
  ])('throws on %s', (_case, text) => {
    expect(() => parseFeed(text)).toThrow('not a feed')
  })
})
