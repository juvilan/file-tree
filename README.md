# file-tree

A Claude Code mod that shows a folder as a collapsible tree in a pane: docked beside the
conversation in the fullscreen layout, above the prompt otherwise.

- Click a folder to expand or collapse it; `→` makes it the top folder, `↑ 상위` goes up one level.
- Click a file to insert `@path` into the prompt.
- `⊟ 모두 접기` folds every open folder.
- Files Claude edits or writes this session get `●`, and their folders open.
- Inside a git repository, modified files read `M`, untracked ones `?`, and a folder
  holding either `•`.
- `.git`, `node_modules`, build output (`dist`, `build`, `.next`, `coverage`, ...),
  Python caches and virtualenvs, `.DS_Store` and `.serena` are hidden.
- Above the tree, a usage section lists the 5-hour and 7-day limits and the context window,
  one per line with a bar, green below 70%, yellow from 70%, red from 90% (reset times in KST);
  the first time a limit passes 90% a toast says so.
- `/tree` toggles the pane (a pane waiting undrawn on a narrow terminal is shown, not closed); `/tree <folder>` shows that folder and remembers it for later
  sessions on this computer; `/tree .` goes back to the session's project folder.

## Install

At the prompt of a terminal session:

```
/plugin install file-tree --marketplace juvilan/file-tree
```

From a shell:

```
claude plugin install file-tree --marketplace juvilan/file-tree
```

The repository is private: the computer installing it needs GitHub access to it
(`gh auth login`).
