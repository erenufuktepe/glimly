import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = new URL('../', import.meta.url)
const read = (file: string) => readFileSync(new URL(file, root), 'utf8').replace(/\r\n/g, '\n')

/** What `./setup.sh --help` prints: the heredoc in its `usage()`. */
const usage = /^usage\(\) \{\n\s*cat <<'EOF'\n([\s\S]*?)\nEOF\n/m.exec(read('setup.sh'))?.[1] ?? ''

/** The arguments of each `./setup.sh` in a piece of shell or usage text. */
const invocations = (text: string) =>
  [...text.matchAll(/\.\/setup\.sh((?: [^\s#;&|`]+)*)/g)].map(([, args]) => args.trim())

/** The subcommand (such as `share-user add`, or none) and the flags of one invocation. */
function parse(args: string) {
  const words = args.replace(/[[\]]/g, '').split(' ').filter(Boolean)
  const subcommand: string[] = []
  for (const word of words) {
    if (!/^[a-z][a-z-]*$/.test(word)) break
    subcommand.push(word)
  }
  return { subcommand: subcommand.join(' '), flags: words.filter((word) => word.startsWith('--')) }
}

function collect(commands: string[], extraFlags: string[] = []) {
  const parsed = commands.map(parse)
  return {
    subcommands: new Set(parsed.map(({ subcommand }) => subcommand).filter(Boolean)),
    flags: new Set([...parsed.flatMap(({ flags }) => flags), ...extraFlags]),
  }
}

/** The long flags listed under "Options:", with or without a short form in front. */
const optionFlags = (text: string) =>
  [...text.matchAll(/^ {2}(?:-\w, )?(--[a-z-]+)/gm)].map(([, flag]) => flag)

/** Fenced blocks and inline code: where the documents give commands. */
const code = (markdown: string) => [...markdown.matchAll(/```[\s\S]*?```|`[^`\n]+`/g)].map(([span]) => span)

describe('setup.sh commands in the docs', () => {
  // The usage lines are indented by two; the prose under them also names ./setup.sh.
  const synopsis = usage.split('\n').filter((line) => line.startsWith('  ./setup.sh'))
  // Each synopsis line ends in a description, two or more spaces away.
  const supported = collect(
    synopsis.flatMap((line) => invocations(line.trim().split(/ {2,}/)[0])),
    optionFlags(usage),
  )
  const documented = collect(
    ['README.md', 'docs/install.md'].flatMap((file) => code(read(file)).flatMap(invocations)),
  )

  it('reads an option listed with a short form', () => {
    expect(optionFlags('Options:\n  -x, --long   does it\n  --other  too')).toEqual(['--long', '--other'])
  })

  it('reads the commands from the usage text', () => {
    expect(synopsis.length).toBeGreaterThan(0)
    expect(supported.flags).toContain('--help')
  })

  it('documents no subcommand or flag that setup.sh does not have', () => {
    expect([...documented.subcommands].filter((name) => !supported.subcommands.has(name))).toEqual([])
    expect([...documented.flags].filter((flag) => !supported.flags.has(flag))).toEqual([])
  })

  it('documents every subcommand and flag that setup.sh has', () => {
    expect([...supported.subcommands].filter((name) => !documented.subcommands.has(name))).toEqual([])
    expect([...supported.flags].filter((flag) => !documented.flags.has(flag))).toEqual([])
  })
})

/** The files and folders in this repository that a document links to or shows. */
const localLinks = (file: string) =>
  [...read(file).matchAll(/\]\(([^)\s]+)\)/g)]
    .map(([, target]) => target.split('#')[0])
    .filter((target) => target && !/^[a-z]+:/i.test(target))

describe('README.md', () => {
  it('links to the install guide, the config reference and the licence', () => {
    expect(localLinks('README.md')).toEqual(
      expect.arrayContaining(['docs/install.md', 'docs/config.md', 'LICENSE']),
    )
  })

  it.each(['README.md', 'CONTRIBUTING.md', 'SECURITY.md'])('%s has no broken local link', (file) => {
    const missing = localLinks(file).filter((target) => !existsSync(fileURLToPath(new URL(target, root))))

    expect(missing).toEqual([])
  })
})
