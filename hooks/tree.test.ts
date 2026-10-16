import { expect, mock, test } from 'claude-code/testing'

// the engine hands fs.list a native path (C:\proj on Windows)
const unix = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

const FS: Record<string, { name: string; kind: 'file' | 'dir' }[]> = {
  '/proj': [
    { name: 'src', kind: 'dir' },
    { name: 'node_modules', kind: 'dir' },
    { name: '.git', kind: 'dir' },
    { name: 'dist', kind: 'dir' },
    { name: '.DS_Store', kind: 'file' },
    { name: 'README.md', kind: 'file' },
    { name: '수업 정리.md', kind: 'file' },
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
// git ls-files -z answers: -m the modified files, -o the untracked ones, relative to cwd, NUL-ended
type Git = { modified?: string; untracked?: string; exitCode?: number }

const ANSWERED = { result: {} as never, text: 'ok' }

// 2026-10-16 03:00 UTC = 12:00 KST
const NOW = Date.UTC(2026, 9, 16, 3, 0)

const measure = (limits: { kind: string; percentUsed: number; resetsAt?: string }[], tokens?: number) => ({
  context: { window: 200000, tokens },
  rateLimits: limits,
  changed: ['rateLimits'],
}) as never

function fakeEngine(
  on: any,
  fills: unknown[],
  stored: Record<string, unknown> = {},
  git: Git = { exitCode: 128 },
  toolAnswer: object = ANSWERED,
  toasts: string[] = [],
) {
  mock.clock(on, { now: NOW })
  mock.store(on, stored)
  on('process.run', (_$: unknown, e: { argv: readonly string[] }) => ({ value: {
    exitCode: git.exitCode ?? 0,
    stdout: (e.argv.includes('-m') ? git.modified ?? '' : git.untracked ?? '').replace(/\n/g, '\0'),
    stderr: '',
    isStdoutTruncated: false,
    isStderrTruncated: false,
  } }))
  on('tool.call', () => toolAnswer)
  on('session.measure', (_$: unknown, e: { changed: string[] }) => ({ changed: e.changed }))
  on('ui.toast', (_$: unknown, e: { text: string }) => {
    toasts.push(e.text)

    return { value: undefined }
  })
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

test('hides build output and OS clutter too', async ($, on) => {
  fakeEngine(on, [])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'dist' })).toBeUndefined()
  expect(await ui.find({ key: '.DS_Store' })).toBeUndefined()
  expect(await ui.find({ key: 'README.md' })).toBeDefined()
  await ui.unmount()
})

test('/tree reopens a pane that waits undrawn instead of closing it', async ($, on) => {
  fakeEngine(on, [])
  const closed: string[] = []
  let isPlaced = false
  on('ui.panes', () => ({ value: [{ id: 'file-tree', title: 'Files', isShown: isPlaced, isFocused: false, isPlaced }] }))
  on('ui.close', (_$: unknown, e: { id: string }) => {
    closed.push(e.id)

    return { value: undefined }
  })

  const reopened = await $.command.run({ command: 'tree', args: '' } as never)
  expect(JSON.stringify(reopened)).toContain('opened')
  expect(closed).toEqual([])

  isPlaced = true
  const shut = await $.command.run({ command: 'tree', args: '' } as never)
  expect(JSON.stringify(shut)).toContain('closed')
  expect(closed).toEqual(['file-tree'])
})

test('a file Claude edits is marked and its folder opened', async ($, on) => {
  fakeEngine(on, [])

  for (const surface of ['terminal', 'desktop'] as const) {
    await $.tool.call({ tool: 'Edit', file_path: '/proj/src/index.ts', old_string: 'a', new_string: 'b' } as never)
    const ui = await $.ui.mount({ ...PANE, surface })
    const edited = await ui.find({ key: 'src/index.ts' })
    expect(edited?.text).toContain('●')
    expect((await ui.find({ key: 'README.md' }))?.text).not.toContain('●')
    await ui.unmount()
  }
})

test('a refused edit marks nothing', async ($, on) => {
  fakeEngine(on, [], {}, { exitCode: 128 }, { deny: 'no' })

  await $.tool.call({ tool: 'Write', file_path: '/proj/README.md', content: 'x' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'README.md' }))?.text).not.toContain('●')
  await ui.unmount()
})

test('git marks modified files M and untracked ones ?', async ($, on) => {
  fakeEngine(on, [], {}, { modified: 'README.md\nsrc/index.ts\n', untracked: 'notes/\nsrc/new.ts\n' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ key: 'README.md' }))?.text).toContain(' M')
    expect((await ui.find({ key: 'src' }))?.text).toContain('•')
    await ui.press({ key: 'src' })
    expect((await ui.find({ key: 'src/index.ts' }))?.text).toContain(' M')
    await ui.press({ key: 'src' })
    await ui.unmount()
  }
})

test('outside a git repository nothing is marked', async ($, on) => {
  fakeEngine(on, [])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'README.md' }))?.text).not.toContain(' M')
  expect((await ui.find({ key: 'src' }))?.text).not.toContain('•')
  await ui.unmount()
})

test('collapse all folds every open folder', async ($, on) => {
  fakeEngine(on, [])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'src' })
    expect(await ui.find({ key: 'src/index.ts' })).toBeDefined()
    await ui.press({ key: 'collapse' })
    expect(await ui.find({ key: 'src/index.ts' })).toBeUndefined()
    await ui.unmount()
  }
})

test('git marks a file whose name is not ASCII', async ($, on) => {
  fakeEngine(on, [], {}, { modified: '수업 정리.md\n' })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: '수업 정리.md' }))?.text).toContain(' M')
  await ui.unmount()
})

test('usage sits above the tree, one figure per line', async ($, on) => {
  fakeEngine(on, [])
  await $.session.measure(measure([
    { kind: 'five_hour', percentUsed: 62, resetsAt: '2026-10-16T06:30:00Z' },
    { kind: 'seven_day', percentUsed: 75 },
  ], 80000))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const five = await ui.find({ key: 'usage:five_hour' })
    expect(five?.text).toContain('5h  ██████░░░░  62%  15:30 리셋')
    expect((await ui.find({ key: 'usage:seven_day' }))?.text).toContain('7d  ███████░░░  75%')
    expect((await ui.find({ key: 'usage:context' }))?.text).toContain('ctx ████░░░░░░  40%')
    const [pane] = await ui.findAll({})
    expect(pane!.text.indexOf('사용량')).toBeLessThan(pane!.text.indexOf('README.md'))
    await ui.unmount()
  }
})

test('no usage section before the first reading', async ($, on) => {
  fakeEngine(on, [])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'usage:five_hour' })).toBeUndefined()
  expect(await ui.find({ key: 'README.md' })).toBeDefined()
  await ui.unmount()
})

test('crossing 90% toasts once per window until it drops back', async ($, on) => {
  const toasts: string[] = []
  fakeEngine(on, [], {}, { exitCode: 128 }, ANSWERED, toasts)

  await $.session.measure(measure([{ kind: 'five_hour', percentUsed: 85 }]))
  await $.session.measure(measure([{ kind: 'five_hour', percentUsed: 91 }]))
  await $.session.measure(measure([{ kind: 'five_hour', percentUsed: 95 }]))
  expect(toasts).toHaveLength(1)
  await $.session.measure(measure([{ kind: 'five_hour', percentUsed: 3 }]))
  await $.session.measure(measure([{ kind: 'five_hour', percentUsed: 92 }]))
  expect(toasts).toHaveLength(2)
})
