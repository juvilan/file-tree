# file-tree

A Claude Code mod that shows a folder as a collapsible tree in a pane: docked beside the
conversation in the fullscreen layout, above the prompt otherwise.

- Click a folder to expand or collapse it; `→` makes it the top folder, `↑ 상위` goes up one level.
- Click a file to insert `@path` into the prompt.
- `.git` and `node_modules` are hidden.
- `/tree` toggles the pane; `/tree <folder>` shows that folder and remembers it for later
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
