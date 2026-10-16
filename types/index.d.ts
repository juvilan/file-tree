export type ExpandedDirs = string[]
export type TreeRoot = string
export type TouchedFiles = string[]
export type Limit = { kind: string; percent: number; resetsAt?: string }
export type Usage = { limits: Limit[]; contextPercent?: number }
// usage windows already warned about past the threshold, by kind
export type Warned = string[]

declare module 'claude-code' {
  interface PluginState {
    'file-tree': { expanded: ExpandedDirs; root: TreeRoot; touched: TouchedFiles; usage: Usage | null; warned: Warned }
  }
}
