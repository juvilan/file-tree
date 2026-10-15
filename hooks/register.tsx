import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { ExpandedDirs, TreeRoot } from '../types'
import { MAX_ROWS, baseName, join, listRows, parent, slashes } from './tree-paths'

const PANE = 'file-tree'
const OPEN_ARGS = { id: PANE, title: 'Files', columns: 40 }
const STORE_KEY = 'root'

const expanded = atom({ plugin: 'file-tree', key: 'expanded' } as const, [] as ExpandedDirs)
const ROOT_REF = { plugin: 'file-tree', key: 'root' } as const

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

export const register: Register = on => {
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
      const isUp = (await $.ui.panes()).some(pane => pane.id === PANE)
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
    const chosen = await chosenRoot($)
    const root = chosen === '' ? slashes(await $.session.root()) : chosen
    const open = new Set(await read($, expanded))
    const rows = await listRows(path => $.fs.list(path), root, '', 0, open)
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
          <Text bold> {baseName(root)}</Text>
        </Box>
        {rows.length === 0 && <Text dimColor>(empty)</Text>}
        {rows.map(row => {
          const indent = '  '.repeat(row.depth)
          if (!row.isDir) {
            return (
              <Button key={row.path} plain onPress={mention(row.path)}>
                {`${indent}  ${row.name}`}
              </Button>
            )
          }
          const mark = open.has(row.path) ? '▾' : '▸'

          return (
            <Box key={`row:${row.path}`} flexDirection="row">
              <Button key={row.path} plain onPress={toggle(row.path)}>
                {`${indent}${mark} ${row.name}/`}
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
