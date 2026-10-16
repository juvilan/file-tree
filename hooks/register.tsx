import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { ExpandedDirs, Limit, TouchedFiles, TreeRoot, Usage, Warned } from '../types'
import { ALERT_AT, formatReset, label, row as usageRow, tone } from './usage-format'
import { MAX_ROWS, ancestors, baseName, gitMarks, join, listRows, parent, relativeTo, slashes } from './tree-paths'

const PANE = 'file-tree'
const OPEN_ARGS = { id: PANE, title: 'Files', columns: 40 }
const STORE_KEY = 'root'

const expanded = atom({ plugin: 'file-tree', key: 'expanded' } as const, [] as ExpandedDirs)
const ROOT_REF = { plugin: 'file-tree', key: 'root' } as const
// files Claude wrote this session, as absolute paths
const touched = atom({ plugin: 'file-tree', key: 'touched' } as const, [] as TouchedFiles)
const usage = atom({ plugin: 'file-tree', key: 'usage' } as const, null as Usage | null)
const warned = atom({ plugin: 'file-tree', key: 'warned' } as const, [] as Warned)
const EDITING_TOOLS = /^(Edit|Write|NotebookEdit)$/
const GIT_TIMEOUT_MS = 5000

// '' follows the session's project root; anything else is a folder the person chose.
// The session value wins once written; before that, the choice of an earlier session.
async function chosenRoot($: any): Promise<TreeRoot> {
  const held = await $.state.get(ROOT_REF)
  if (held.version > 0) return held.value ?? ''
  const stored = await $.store.get(STORE_KEY)

  return typeof stored === 'string' ? stored : ''
}

async function chooseRoot($: any, root: TreeRoot) {
  await $.state.set(ROOT_REF, root)
  await update($, expanded, () => [])
  if (root === '') await $.store.delete(STORE_KEY)
  else await $.store.set(STORE_KEY, root)
}

async function treeRoot($: any) {
  const chosen = await chosenRoot($)

  return { chosen, root: chosen === '' ? slashes(await $.session.root()) : chosen }
}

async function git($: any, root: string, args: string[]) {
  const ran = await $.process.run(['git', 'ls-files', '-z', ...args], { cwd: root, timeoutMs: GIT_TIMEOUT_MS })

  return ran.exitCode === 0 ? ran.stdout : undefined
}

// marks for git's modified and untracked files; none outside a repository
async function readGitMarks($: any, root: string) {
  try {
    const modified = await git($, root, ['-m'])
    if (modified === undefined) return () => ''
    const untracked = await git($, root, ['-o', '--exclude-standard', '--directory'])

    return gitMarks(modified, untracked ?? '')
  } catch (error) {
    $.ui.log(`file-tree: git status unavailable: ${String(error)}`, { to: 'debug' })

    return () => ''
  }
}

// remember a file Claude wrote and open the folders down to it
async function markTouched($: any, filePath: string) {
  const path = slashes(filePath)
  await update($, touched, list => (list.includes(path) ? list : [...list, path]))
  const rel = relativeTo((await treeRoot($)).root, path)
  if (rel === undefined) return
  await update($, expanded, list => [...new Set([...list, ...ancestors(rel)])])
}

type Reading = {
  context: { percent?: number; tokens?: number; window: number }
  rateLimits: readonly { kind: string; percentUsed: number; resetsAt?: string }[]
}

// the engine's percent when it gives one, else the tokens over the window
const contextPercent = ({ percent, tokens, window }: Reading['context']) =>
  percent ?? (tokens !== undefined && window > 0 ? (tokens / window) * 100 : undefined)

const toUsage = (reading: Reading): Usage => ({
  limits: reading.rateLimits.map(({ kind, percentUsed, resetsAt }) => ({ kind, percent: percentUsed, resetsAt })),
  contextPercent: contextPercent(reading.context),
})

// toast a window the first time it passes the threshold; forget it once it drops back
async function warnPastThreshold($: any, limits: Limit[]) {
  const before = await read($, warned)
  const over = limits.filter(limit => limit.percent >= ALERT_AT).map(limit => limit.kind)
  for (const limit of limits) {
    if (over.includes(limit.kind) && !before.includes(limit.kind)) {
      $.ui.toast(`사용 제한 ${label(limit.kind)} ${limit.percent}% — 리셋 전까지 아껴 쓰세요`)
    }
  }
  await update($, warned, () => over)
}

export const register: Register = on => {
  on('session.measure', async ($, e, next) => {
    const now = toUsage(e)
    await update($, usage, () => now)
    await warnPastThreshold($, now.limits)

    return next(e)
  })

  on('tool.call', { tool: EDITING_TOOLS }, async ($, e, next) => {
    const ran = await next(e)
    const filePath = (e as { file_path?: unknown }).file_path ?? (e as { notebook_path?: unknown }).notebook_path
    const isWritten = ran.deny === undefined && ran.isError !== true
    if (isWritten && typeof filePath === 'string') await markTouched($, filePath)

    return ran
  }).catch(($, e, next) => next(e)) // marking failed: the tool's own result still goes through

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tree',
      description: 'Toggle the folder tree pane; /tree <folder> shows that folder, /tree . the project',
    })
    void $.ui.open(OPEN_ARGS)
    const started = await next(e)
    // a reload starts the module over: pick up the figures the session already has
    const reading = await $.session.usage()
    if (reading.rateLimits.length > 0) await update($, usage, () => toUsage(reading))

    return started
  })

  on('command.run', { command: 'tree' }, async ($, e) => {
    const target = e.args.trim()
    if (target === '') {
      // a pane opened unasked on a narrow terminal waits undrawn: show it, don't close it
      const isUp = (await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced)
      if (isUp) {
        await $.ui.close({ id: PANE })

        return { text: 'File tree closed.' }
      }
      await $.ui.open(OPEN_ARGS)

      return { text: 'File tree opened.' }
    }

    if (target === '.') {
      await chooseRoot($, '')
      await $.ui.open(OPEN_ARGS)

      return { text: 'File tree shows the project root.' }
    }

    const stat = await $.fs.stat(target, { resolve: true }).catch(() => undefined)
    if (stat?.kind !== 'dir') return { text: `Not a folder: ${target}` }

    const root = slashes(stat.realPath ?? target)
    await chooseRoot($, root)
    await $.ui.open(OPEN_ARGS)

    return { text: `File tree shows ${root} (kept for later sessions; /tree . to undo).` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { chosen, root } = await treeRoot($)
    const open = new Set(await read($, expanded))
    const written = new Set(await read($, touched))
    const rows = await listRows(path => $.fs.list(path), root, '', 0, open)
    const gitMark = await readGitMarks($, root)
    const mark = (entry: { path: string; isDir: boolean; name: string; depth: number }) =>
      `${gitMark(entry)}${written.has(join(root, entry.path)) ? ' ●' : ''}`
    const figures = await read($, usage)
    const now = await $.clock.now()
    const toggle = (path: string) => () =>
      update($, expanded, list =>
        list.includes(path) ? list.filter(one => one !== path) : [...list, path],
      )
    const enter = (path: string) => () => chooseRoot($, join(root, path))
    const up = () => (parent(root) === root ? undefined : chooseRoot($, parent(root)))
    // paths under the project root stay relative; a chosen folder's are spelled in full
    const mention = (path: string) => () =>
      $.prompt.fill({ text: `@${chosen === '' ? path : join(root, path)} `, mode: 'insert' })

    return (
      <Box flexDirection="column">
        {figures !== null && figures.limits.length > 0 && (
          <Box key="usage" flexDirection="column" marginBottom={1}>
            <Text dimColor>── 사용량 ──</Text>
            {figures.limits.map(limit => {
              const reset = limit.resetsAt === undefined ? undefined : formatReset(limit.resetsAt, now)

              return (
                <Box key={`usage:${limit.kind}`}>
                  <Text color={tone(limit.percent)}>
                    {usageRow(label(limit.kind), limit.percent)}
                    {reset === undefined ? '' : `  ${reset} 리셋`}
                  </Text>
                </Box>
              )
            })}
            {figures.contextPercent !== undefined && (
              <Box key="usage:context">
                <Text color={tone(figures.contextPercent)}>{usageRow('ctx', figures.contextPercent)}</Text>
              </Box>
            )}
          </Box>
        )}
        <Box flexDirection="row">
          <Button key="up" plain onPress={up}>↑ 상위</Button>
          <Button key="collapse" plain onPress={() => update($, expanded, () => [])}> ⊟ 모두 접기</Button>
          <Text bold> {baseName(root)}</Text>
        </Box>
        {rows.length === 0 && <Text dimColor>(empty)</Text>}
        {rows.map(row => {
          const indent = '  '.repeat(row.depth)
          if (!row.isDir) {
            return (
              <Button key={row.path} plain onPress={mention(row.path)}>
                {`${indent}  ${row.name}${mark(row)}`}
              </Button>
            )
          }
          const arrow = open.has(row.path) ? '▾' : '▸'

          return (
            <Box key={`row:${row.path}`} flexDirection="row">
              <Button key={row.path} plain onPress={toggle(row.path)}>
                {`${indent}${arrow} ${row.name}/${mark(row)}`}
              </Button>
              <Button key={`enter:${row.path}`} plain onPress={enter(row.path)}> →</Button>
            </Box>
          )
        })}
        {rows.length >= MAX_ROWS && <Text dimColor>… more entries hidden</Text>}
      </Box>
    )
  })
}
