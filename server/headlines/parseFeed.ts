import { XMLParser } from 'fast-xml-parser'
import type { HeadlineItem } from '../../shared/api'

const SUMMARY_LENGTH = 200
/** How much of an element's text is looked at. */
const TEXT_LENGTH = 10_000

const parser = new XMLParser({
  ignoreAttributes: false,
  // A title such as "2027" stays text.
  parseTagValue: false,
  htmlEntities: true,
  isArray: (name) => ['item', 'entry', 'link', 'enclosure', 'media:content'].includes(name),
})

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  ndash: '–',
  mdash: '—',
  hellip: '…',
}

const ACCENTS: Record<string, string> = {
  grave: '\u0300',
  acute: '\u0301',
  circ: '\u0302',
  tilde: '\u0303',
  uml: '\u0308',
  ring: '\u030a',
  cedil: '\u0327',
}

type Node = Record<string, unknown>

/** The items of an RSS 2.0 or Atom document that have a title and a date. Throws on anything else. */
export function parseFeed(xml: string): { source: string; items: HeadlineItem[] } {
  // The parser accepts a document cut off half-way; its missing closing tag gives it away.
  // Trailing comments come off one at a time: a single pattern for them backtracks exponentially.
  let end = xml.trimEnd()
  while (end.endsWith('-->')) {
    const comment = end.lastIndexOf('<!--')
    if (comment < 0) break
    end = end.slice(0, comment).trimEnd()
  }
  if (!/<\/(rss|feed)\s*>$/.test(end)) throw new Error('not a feed')

  const document = parser.parse(wrapXhtml(xml)) as { rss?: { channel?: Node }; feed?: Node }
  const channel = document.rss?.channel
  const root = channel ?? document.feed
  if (!root) throw new Error('not a feed')

  const source = plain(root.title)
  const entries = ((channel ? root.item : root.entry) ?? []) as Node[]
  const items = entries.flatMap((entry): HeadlineItem[] => {
    const title = plain(entry.title)
    const date = Date.parse(text(channel ? entry.pubDate : (entry.updated ?? entry.published)))
    if (!title || Number.isNaN(date)) return []
    return [
      {
        title,
        summary: cut(plain(channel ? entry.description : (entry.summary ?? entry.content))),
        source,
        published: new Date(date).toISOString(),
        link: channel ? webUrl(text((entry.link as unknown[])?.[0])) : atomLink(entry),
        image: image(entry),
      },
    ]
  })
  return { source, items }
}

/** XHTML content is markup inside the XML: keep it as text, or its words come out of order. */
function wrapXhtml(xml: string): string {
  const opening = /<(title|summary|content)\b[^<>]*>/g
  const unclosed = new Set<string>()
  let out = ''
  let kept = 0
  for (let match; (match = opening.exec(xml));) {
    const [tag, name] = match
    const closing = `</${name}>`
    if (unclosed.has(closing) || tag.endsWith('/>') || !/\btype=["']xhtml["']/.test(tag)) continue
    const close = xml.indexOf(closing, opening.lastIndex)
    if (close < 0) {
      // Looked for once: searching again from every later tag would be quadratic.
      unclosed.add(closing)
      continue
    }
    out += `${xml.slice(kept, opening.lastIndex)}<![CDATA[${xml.slice(opening.lastIndex, close)}]]>`
    kept = close
    opening.lastIndex = close + closing.length
  }
  return out + xml.slice(kept)
}

/** `html` without its comments, scripts and styles. One that never closes is left in. */
function withoutBlocks(html: string): string {
  const opening = /<!--|<(script|style)\b/gi
  const unclosed = new Set<string>()
  let out = ''
  let kept = 0
  for (let match; (match = opening.exec(html));) {
    const end = match[1] ? `</${match[1].toLowerCase()}>` : '-->'
    if (unclosed.has(end)) continue
    const closing = new RegExp(end, 'gi')
    closing.lastIndex = opening.lastIndex
    if (!closing.test(html)) {
      unclosed.add(end)
      continue
    }
    out += `${html.slice(kept, match.index)} `
    kept = opening.lastIndex = closing.lastIndex
  }
  return out + html.slice(kept)
}

/** The first `TEXT_LENGTH` characters, less any tag the cut goes through. */
function head(html: string): string {
  if (html.length <= TEXT_LENGTH) return html
  const start = html.slice(0, TEXT_LENGTH)
  const tag = start.lastIndexOf('<')
  return tag > start.lastIndexOf('>') ? start.slice(0, tag) : start
}

/** An element's text, whether or not it has attributes. */
function text(node: unknown): string {
  const value = typeof node === 'object' && node !== null ? (node as Node)['#text'] : node
  return typeof value === 'string' ? value : ''
}

/** The element's text without HTML tags, entities decoded and whitespace collapsed. */
function plain(node: unknown): string {
  return (
    withoutBlocks(head(text(node)))
      // Inline tags can sit inside a word; any other tag separates words.
      .replace(/<\/?(a|b|i|u|em|strong|span|sup|sub)\b[^<>]*>/gi, '')
      .replace(/<\/?[a-z!][^<>]*>/gi, ' ')
      .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (_match, name: string) => decode(name))
      .replace(/\s+/g, ' ')
      .trim()
  )
}

/** What an HTML entity stands for; an unknown one is dropped. */
function decode(name: string): string {
  if (name.startsWith('#')) {
    const code = Number(name[1].toLowerCase() === 'x' ? `0${name.slice(1)}` : name.slice(1))
    return code <= 0x10ffff ? String.fromCodePoint(code) : ''
  }
  if (Object.hasOwn(NAMED, name)) return NAMED[name]
  const [, letter, accent] = /^([a-z])(grave|acute|circ|tilde|uml|ring|cedil)$/i.exec(name) ?? []
  return letter ? (letter + ACCENTS[accent.toLowerCase()]).normalize() : ''
}

/** At most `SUMMARY_LENGTH` characters, cut between words, plus `…`. */
function cut(summary: string): string {
  if (summary.length <= SUMMARY_LENGTH) return summary
  const space = summary.lastIndexOf(' ', SUMMARY_LENGTH)
  // A single long word is cut where it is, but not through a surrogate pair.
  const end = space > 0 ? space : SUMMARY_LENGTH
  return `${summary.slice(0, end).replace(/[\ud800-\udbff]$/, '')}…`
}

function webUrl(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null
}

function atomLink(entry: Node): string | null {
  const links = (entry.link ?? []) as Node[]
  const link = links.find((l) => (l['@_rel'] ?? 'alternate') === 'alternate')
  return webUrl(String(link?.['@_href'] ?? ''))
}

/** The first `enclosure` or `media:content` that is a picture. */
function image(entry: Node): string | null {
  const enclosures = (entry.enclosure ?? []) as Node[]
  const media = (entry['media:content'] ?? []) as Node[]
  const picture =
    enclosures.find((e) => String(e['@_type']).startsWith('image/')) ??
    // `media:content` often says nothing about what it is: then it is taken as a picture.
    media.find((m) => String(m['@_medium'] ?? m['@_type'] ?? 'image').startsWith('image'))
  return webUrl(String(picture?.['@_url'] ?? ''))
}
