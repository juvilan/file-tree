import { expect, mock, test } from 'claude-code/testing'

// the engine hands fs.list a native path (C:\proj on Windows)
const unix = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

const FS: Record<string, { name: string; kind: 'file' | 'dir' }[]> = {
  '/proj': [
    { name: 'src', kind: 'dir' },
    { name: 'node_modules', kind: 'dir' },
    { name: '.git', kind: 'dir' },
    { name: 'README.md', kind: 'file' },
  ],
  '/proj/src': [{ name: 'index.ts', kind: 'file' }],
  '/other': [{ name: 'notes.md', kind: 'file' }],
  '/': [
    { name: 'proj', kind: 'dir' },
    { name: 'other', kind: 'dir' },
  ],
}

const PANE = {
  plugin: 'file-tree',
  component: 'Pane',
  requestId: 'file-tree',
  props: { id: 'file-tree', title: 'Files' } as never,
} as const

// the project root is /proj; the shell's cwd has wandered off to /other
function fakeEngine(on: any, fills: unknown[], stored: Record<string, unknown> = {}) {
  mock.store(on, stored)
  on('session.root', () => ({ value: '/proj' }))
  on('session.cwd', () => ({ value: '/other' }))
  on('fs.list', (_$: unknown, e: { path: string }) => ({ value:
    (FS[unix(e.path)] ?? []).map(entry => ({ ...entry, size: 0, mtimeMs: 0, isLink: false })) }),
  )
  on('fs.stat', (_$: unknown, e: { path: string }) =>
    FS[unix(e.path)]
      ? { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false, realPath: unix(e.path) } }
      : { deny: 'ENOENT' },
  )
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('prompt.fill', (_$: unknown, e: { text: string; mode: string }) => {
    fills.push({ text: e.text, mode: e.mode })

    return { isFilled: true }
  })
}

test('shows the project root, hides .git and node_modules, toggles folders', async ($, on) => {
  const fills: unknown[] = []
  fakeEngine(on, fills)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ key: 'src' })).toBeDefined()
    expect(await ui.find({ key: 'README.md' })).toBeDefined()
    expect(await ui.find({ key: 'notes.md' })).toBeUndefined()
    expect(await ui.find({ key: 'node_modules' })).toBeUndefined()
    expect(await ui.find({ key: '.git' })).toBeUndefined()
    expect(await ui.find({ key: 'src/index.ts' })).toBeUndefined()

    await ui.press({ key: 'src' })
    expect(await ui.find({ key: 'src/index.ts' })).toBeDefined()

    await ui.press({ key: 'src' })
    expect(await ui.find({ key: 'src/index.ts' })).toBeUndefined()

    await ui.press({ key: 'README.md' })
    await ui.unmount()
  }
  expect(fills).toEqual([
    { text: '@README.md ', mode: 'insert' },
    { text: '@README.md ', mode: 'insert' },
  ])
})

test('a file under an open folder inserts its relative path', async ($, on) => {
  const fills: unknown[] = []
  fakeEngine(on, fills)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'src' })
  await ui.press({ key: 'src/index.ts' })
  expect(fills).toEqual([{ text: '@src/index.ts ', mode: 'insert' }])
  await ui.unmount()
})

test('/tree <folder> shows that folder, and inserts paths under it', async ($, on) => {
  const fills: unknown[] = []
  fakeEngine(on, fills)

  const ran = await $.command.run({ command: 'tree', args: '/other' } as never)
  expect(JSON.stringify(ran)).toContain('/other')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'notes.md' })).toBeDefined()
  expect(await ui.find({ key: 'README.md' })).toBeUndefined()
  await ui.press({ key: 'notes.md' })
  expect(fills).toEqual([{ text: '@/other/notes.md ', mode: 'insert' }])
  await ui.unmount()
})

test('/tree <missing folder> says so and keeps the tree', async ($, on) => {
  fakeEngine(on, [])

  const ran = await $.command.run({ command: 'tree', args: '/nowhere' } as never)
  expect(JSON.stringify(ran)).toContain('/nowhere')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'README.md' })).toBeDefined()
  await ui.unmount()
})

test('a root chosen in an earlier session is read from the store', async ($, on) => {
  fakeEngine(on, [], { root: '/other' })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'notes.md' })).toBeDefined()
  expect(await ui.find({ key: 'README.md' })).toBeUndefined()
  await ui.unmount()
})

test('/tree . goes back to the project root', async ($, on) => {
  fakeEngine(on, [], { root: '/other' })

  const ran = await $.command.run({ command: 'tree', args: '.' } as never)
  expect(JSON.stringify(ran)).toContain('project root')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'README.md' })).toBeDefined()
  expect(await ui.find({ key: 'notes.md' })).toBeUndefined()
  await ui.unmount()
})

test('up climbs to the parent folder, enter makes a folder the root', async ($, on) => {
  const fills: unknown[] = []
  fakeEngine(on, fills)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'up' })
    expect(await ui.find({ key: 'proj' })).toBeDefined()
    expect(await ui.find({ key: 'README.md' })).toBeUndefined()

    await ui.press({ key: 'enter:other' })
    expect(await ui.find({ key: 'notes.md' })).toBeDefined()
    await ui.press({ key: 'notes.md' })

    await ui.press({ key: 'up' })
    await ui.press({ key: 'enter:proj' })
    await ui.press({ key: 'enter:src' })
    expect(await ui.find({ key: 'index.ts' })).toBeDefined()
    await ui.press({ key: 'index.ts' })
    await $.command.run({ command: 'tree', args: '.' } as never)
    await ui.unmount()
  }
  expect(fills).toEqual([
    { text: '@/other/notes.md ', mode: 'insert' },
    { text: '@/proj/src/index.ts ', mode: 'insert' },
    { text: '@/other/notes.md ', mode: 'insert' },
    { text: '@/proj/src/index.ts ', mode: 'insert' },
  ])
})

test('up at the top of the drive stays there', async ($, on) => {
  fakeEngine(on, [], { root: '/' })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'up' })
  expect(await ui.find({ key: 'proj' })).toBeDefined()
  await ui.unmount()
})
