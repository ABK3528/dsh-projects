# dsh-projects

English | [中文](README.zh.md)

Claude-style **Projects** for [DeepSeek Harness](https://www.deepseek.com/harness/) (DSH). A project groups
threads around shared instructions, files and memory. Every thread in the project sees all three,
automatically.

- **Project list**: search, sort by activity (including thread activity), name or creation date,
  star, archive.
- **Project page**: "How can I help you today?" composer that creates a thread and sends your
  message, the project's threads ("Last message …"), and a side column with Memory, Instructions
  and Files, as in Claude.
- **Instructions**: custom instructions for every thread of the project.
- **Files** (project knowledge): upload files, drag and drop, or add text content. Files stay fully in
  context until they get large, then the agent switches to reading the files it needs ("retrieving").
  A capacity bar shows how much is used.
- **Memory**: a short project memory shared by every thread. Agents keep it up to date as threads
  establish decisions, preferences and context; you can view, edit or clear it.
- **Edit details / Archive / Delete project**, like Claude. Archiving only hides a project from the
  list.

## How it works

A project is a folder. The plugin keeps a small index in `~/.dsh/projects/index.json`. The project's
settings and knowledge live in the folder itself:

```
<project folder>/
  .dsh-project/
    project.json      # name, description, instructions, starred, archived
    memory.md         # project memory
    knowledge/        # project files, as uploaded
```

Each project folder is also a DSH **workspace**, so its threads are that workspace's sessions. They
show up in the sidebar like any other session.

The host half of the plugin adds one **system prompt section**. When a session's working directory
is inside a project folder (the deepest one wins), the agent gets the project's description,
instructions, files and memory. The section is rebuilt when anything changes, so edits apply to
running threads from their next turn.

Files are inlined when their total text is at most `inlineTokens` (32,000 estimated tokens by
default). Beyond that, the agent gets the file list and the folder path and is told to read the
relevant files with its file tools. Binary files, such as images and PDFs, are always listed and
never inlined.

Memory is `memory.md`. The prompt shows its content and its path, and asks the agent to update it
quietly with its file tools when a thread establishes something later threads should know. Writing
it needs a permission mode that allows edits in the workspace.

## Install

Requires DSH 0.3.x. The package is not on npm yet, so install it from a clone:

```bash
git clone https://github.com/ABK3528/dsh-projects.git
```

```bash
dsh plugin --profile desktop add ./dsh-projects
```

Then restart DeepSeek Harness. A **Projects** entry appears in the left sidebar. For the web UI,
use `--profile web` instead. The profile links to the clone, so `git pull` updates the plugin after
a restart.

## Use

1. **Projects → New project**. Give it a name and description, and either let it create a new
   folder (default parent `~/Documents/DSH Projects`, set with `projectsDir`) or pick an existing folder, such as a code
   repository.
2. **Instructions → Set project instructions** to tell the agent how to work in this project.
3. **Files → Add files** (or drag and drop) or **Add text content**. Each file can be up to 10 MB.
4. Type in the box at the top of the project page and press Enter. A new thread opens in the
   project's workspace and your message is sent with the session's default model. If it cannot be
   sent (for example, no model is configured yet), the text is left in the new thread's composer.

Any session started in the project folder by other means (the sidebar, the TUI, `dsh headless`) gets
the project context too.

## Configuration

In your profile's `cordis.patch.yml`:

```yaml
- id: dsh-projects
  config:
    projectsDir: ~/code/dsh-workspaces   # where "new folder" projects go (default: ~/Documents/DSH Projects)
    inlineTokens: 32000   # inline files up to this many estimated tokens
    memory: true          # project memory; false removes it from prompts and the UI
```

## Differences from Claude Projects

- No sharing or team visibility. Projects are local folders.
- You cannot move an existing chat into a project: DSH sessions belong to the workspace they were
  created in. Any session started inside the project folder belongs to the project.
- No GitHub or Google Drive file sources. Upload files or add text instead.
- Retrieval past the inline budget is the agent reading files with its own tools, not vector search.
- Memory is written by the agent during threads, not by a background summarizer, and only covers
  threads that ran while the plugin was installed.
- The project composer is plain text: no attachments or model picker. Use the thread's own composer
  for those.

## Development

```bash
npm install
```

```bash
npm test
```

```bash
npm run build
```

- `src/`: host plugin (Node). `store.js` is the file store, `prompt.js` builds the system prompt
  section, `index.js` wires it up and serves `/api/dsh-projects/v1/*` for the UI.
- `client/`: browser UI (React, plain JSX). `npm run build` bundles it into `lib/client.js` with
  esbuild. The built file is committed so the package installs without a build step.

To try changes without touching your real DSH data, use a throwaway home:

```bash
DSH_HOME=/tmp/dsh-dev dsh plugin --profile web add "$PWD" && DSH_HOME=/tmp/dsh-dev dsh web
```

## License

MIT
