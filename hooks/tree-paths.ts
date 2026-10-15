// Paths here are spelled with forward slashes: C:/Users/user, or /proj in tests

export type Row = { path: string; name: string; depth: number; isDir: boolean }

const HIDDEN = new Set([
  '.git', 'node_modules', '.DS_Store', 'dist', 'build', '.next', '.turbo', 'coverage',
  'venv', '.venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.serena',
])
export const MAX_ROWS = 400

export const slashes = (path: string) => {
  const forward = path.replace(/\\/g, '/')
  const trimmed = forward.replace(/\/+$/, '')
  if (trimmed === '') return '/'

  return /^[A-Za-z]:$/.test(trimmed) ? `${trimmed}/` : trimmed
}

export const join = (root: string, rel: string) =>
  rel === '' ? root : root.endsWith('/') ? `${root}${rel}` : `${root}/${rel}`

// the folder above; a drive or filesystem top stays where it is
export const parent = (path: string) => {
  const cut = path.replace(/\/$/, '').lastIndexOf('/')
  if (cut < 0) return path
  const head = path.slice(0, cut)
  if (head === '') return '/'

  return /^[A-Za-z]:$/.test(head) ? `${head}/` : head
}

export const baseName = (path: string) => path.split('/').filter(Boolean).pop() ?? path

const byKindThenName = (a: Row, b: Row) =>
  a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1

type ListDir = (path: string) => Promise<{ name: string; kind: string }[]>

export async function listRows(list: ListDir, root: string, rel: string, depth: number, open: Set<string>): Promise<Row[]> {
  const entries = await list(join(root, rel)).catch(() => [])
  const rows: Row[] = entries
    .filter(entry => !HIDDEN.has(entry.name))
    .map(entry => ({
      path: rel === '' ? entry.name : `${rel}/${entry.name}`,
      name: entry.name,
      depth,
      isDir: entry.kind === 'dir',
    }))
    .sort(byKindThenName)

  const out: Row[] = []
  for (const row of rows) {
    if (out.length >= MAX_ROWS) break
    out.push(row)
    if (row.isDir && open.has(row.path)) {
      out.push(...(await listRows(list, root, row.path, depth + 1, open)))
    }
  }

  return out.slice(0, MAX_ROWS)
}

// the folders above a relative path, outermost first: a/b/c.ts → a, a/b
export const ancestors = (rel: string) =>
  rel.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))

// a path under root, relative to it; undefined when it lies elsewhere
export const relativeTo = (root: string, path: string) => {
  const head = root.endsWith('/') ? root : `${root}/`
  const full = slashes(path)

  return full.startsWith(head) ? full.slice(head.length) : undefined
}

// git ls-files -z output: NUL-ended paths, spelled as they are (no quoting, no trim)
const entries = (text: string) => text.split('\0').filter(Boolean)

// git ls-files -z output (-m modified, -o --directory untracked) → a mark per row
export function gitMarks(modified: string, untracked: string) {
  const changed = new Set(entries(modified))
  const fresh = new Set(entries(untracked))
  const all = [...changed, ...fresh]

  return (row: Row) => {
    if (changed.has(row.path)) return ' M'
    if (fresh.has(row.path) || fresh.has(`${row.path}/`)) return ' ?'
    if (row.isDir && all.some(path => path.startsWith(`${row.path}/`))) return ' •'

    return ''
  }
}
