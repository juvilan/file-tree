import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { ExpandedDirs, TouchedFiles, TreeRoot } from '../types'
import { MAX_ROWS, ancestors, baseName, gitMarks, join, listRows, parent, relativeTo, slashes } from './tree-paths'

const PANE = 'file-tree'
const OPEN_ARGS = { id: PANE, title: 'Files', columns: 40 }
const STORE_KEY = 'root'

const expanded = atom({ plugin: 'file-tree', key: 'expanded' } as const, [] as ExpandedDirs)
const ROOT_REF = { plugin: 'file-tree', key: 'root' } as const
// files Claude wrote this session, as absolute paths
const touched = atom({ plugin: 'file-tree', key: 'touched' } as const, [] as TouchedFiles)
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

export const register: Register = on => {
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

    return next(e)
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
    const mark = (row: { path: string; isDir: boolean; name: string; depth: number }) =>
      `${gitMark(row)}${written.has(join(root, row.path)) ? ' ●' : ''}`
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
