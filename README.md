# Task Auto Move

An Obsidian plugin that moves a checked task from above the completion heading to below it automatically.

勾选任务后，自动把该任务移动到“已完成”标题下方。

## Features

- Works in both editing and reading views: editor changes and reading-mode checkbox changes are handled.
- Moves tasks below a configurable completion heading.
- Creates the completion heading if it does not exist.
- Skips YAML frontmatter and fenced code blocks.
- Works on macOS, Windows, iOS and Android.
- Includes a manual command: **Move checked tasks below the completion heading**.
- Includes **Enable auto move for current note** for quick mobile setup.

## Installation

### BRAT (iOS/Android/macOS/Windows)

1. Install **BRAT** from Obsidian's community plugin browser.
2. Open **Settings → BRAT → Add Beta plugin**.
3. Enter:

   ```text
   derrickliang777-creator/obsidian-task-auto-move
   ```

4. Add the plugin and enable **Task Auto Move** under **Settings → Community plugins**.

### Manual installation

Copy `main.js`, `manifest.json`, and `styles.css` into:

```text
<Vault>/.obsidian/plugins/task-auto-move/
```

Restart Obsidian and enable the plugin.

## Usage

1. Open the plugin settings.
2. Set **Target file** to the note you want to manage. Leave it empty to apply to all notes.
3. Set **Completion heading**, default `## ✔️ 已完成`.
4. Enable the plugin.
5. On mobile, the fastest setup is the command **Enable auto move for current note**.

> This plugin modifies note contents. It is disabled by default on a fresh installation. Configure the target note before enabling it.

## Format

```markdown
- [ ] Task one
- [ ] Task two

## ✔️ 已完成

- [x] Completed task
```

When a task above the completion heading becomes checked, it is moved below the heading. This works in both Live Preview and Reading view.

## License

MIT
