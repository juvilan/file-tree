export type ExpandedDirs = string[]
export type TreeRoot = string

declare module 'claude-code' {
  interface PluginState {
    'file-tree': { expanded: ExpandedDirs; root: TreeRoot }
  }
}
