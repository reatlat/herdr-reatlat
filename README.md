# DarkPhoenix

DarkPhoenix is a square-cornered layout for [Herdr](https://github.com/herdrdev/herdr-app). It puts projects, worktrees, and agent sessions in one sidebar, with files, changes, commit history, and issues beside the terminal.

## Thanks to ProdAdvice

DarkPhoenix started as a fork of [ProdAdvice](https://github.com/Dan4eck/herdr-prodsovet) by [Daniel (Dan4eck)](https://github.com/Dan4eck) and its contributors. I wanted to keep the layout I liked and make it my own. That grew into machine-level project groups, a Copilot mascot, and four palettes built around the same square layout. Thanks to Daniel and everyone who worked on the original. DarkPhoenix is still a fork, with its own direction.

![DarkPhoenix with four coding agents and the Changes panel open](preview.png)

<details>
<summary>Four agents with the Changes panel closed</summary>

![Claude Code, Codex, Grok Build and GitHub Copilot in a two-by-two split](preview-agents.png)

</details>

## Project groups

In DarkPhoenix, click a machine heading to collapse or expand its projects. Right-click the heading to create a group. Use a project's `…` button to move it to a group or ungroup it. Use the group's `…` button to rename or remove it. Removing a group keeps its projects in the sidebar. Groups never move checkouts or close terminals.

To seed a group with existing checkouts before opening them, create `~/.config/herdr-app/project-folders.json`:

```json
{
  "groups": [
    { "machine": "devbox", "name": "Websites", "repos": ["/home/dev/Work/site"] }
  ]
}
```

Use the Herdr machine name, or `null` for the local machine. The app saves subsequent group edits separately from this seed file. Set `localLabel` at the top level to customize the local machine heading. Keep real paths in your local file, not in Git.

## Install

Clone [this fork](https://github.com/reatlat/herdr-darkphoenix) and run the installer from its root. You need Herdr (opened at least once), Python, and ripgrep. History uses Git. The Issues panel also uses `gh`. To have an agent install it, give them this:

```text
Install the Herdr layout DarkPhoenix from this checkout. Read ACCESS.md and tell me what the mods run and read.
Run `python3 install.py` on macOS or `py install.py` on Windows (a dry run, it writes
nothing) and show me the plan. After I agree, run it again with --apply, without
--with-limits. If a name or a key is already taken, stop and ask me. Then run
`herdr-app check` on each of the five installed mods and switch with:
herdr-app do layout.switch --name DarkPhoenix
```

Use this fork’s installer rather than copying the layout and mod folders. The installer also adds the themes, thumbnails, and shortcuts.

<details>
<summary>By hand, and Windows</summary>

macOS:

```sh
python3 install.py           # the plan; writes nothing
python3 install.py --apply
herdr-app do layout.switch --name DarkPhoenix
```

Windows 10/11 x64, in PowerShell, with [Python 3](https://www.python.org/downloads/):

```powershell
winget install BurntSushi.ripgrep.MSVC   # if rg is missing; then restart Herdr
py install.py --apply
herdr-app do layout.switch --name DarkPhoenix
```

Windows support comes from ProdAdvice. DarkPhoenix was verified on macOS, not on Windows.

</details>

The installer stops on conflicting names or shortcuts. Use `--skip-conflicting-keys` to keep your shortcuts. The installer does not switch layouts for you.

## What you get

**One tree.** Sessions are grouped by project, worktrees sit on the line of their
project, and the current session is highlighted in place. The SESSIONS tab is the same
agents as one flat list, by status or in your own order. `Cmd+N` opens a project on this
or another machine; `+` starts a session, terminal or worktree.

**Agents you can read at a glance.** Every agent has an animated pixel mascot: it works,
asks for attention, finishes and sleeps. Claude Code, Codex, Copilot, Gemini, Hermes, and
Antigravity each have their own; Antigravity is a bubbling flask. Sub-agents appear
beneath their parent, and a detached one can go back to it from its card or tab menu.
On macOS, Antigravity sessions are named after their conversation.

**Files beside the terminal.** A file tree, file tabs with an editor and Markdown preview,
and project search with `Cmd+Shift+O`: file names, text in files and open terminals.
Drag a file or folder from the tree, or an open file by its name in the editor, onto a
terminal to paste its path. Dropped onto a terminal on another machine, a local file is
copied there by Herdr. A file another program changes reloads in its tab unless you have
unsaved edits.

**Changes, History and Issues.** Review and commit changes. In History, select a commit
to see its files and diff or copy its SHA. Issues uses `gh` to read, create and edit issues. While Changes is on screen
it suggests a commit subject by itself: this runs your own Codex CLI, if it is
installed, and sends excerpts of the diff through your Codex account. Nothing is committed until you press Enter or Commit.

**Fork a conversation.** `Cmd+Shift+F` opens a fork of the focused Claude Code or Codex
conversation in a new tab; the original stays where it is. Codex needs
`/title thread-id thread-name project-name` once: see [RECIPE.md](RECIPE.md).

## Keys

| macOS | Windows | Does |
|---|---|---|
| `Cmd+N` | `Ctrl+Shift+N` | open a project |
| `Cmd+P` | `Ctrl+Shift+K` | pick a session |
| `Cmd+T`, `Cmd+D` / `Cmd+Shift+D` | `Ctrl+Shift+T`, `Ctrl+Shift+O` / `Ctrl+Shift+E` | terminal, split right / down in the project root |
| `Cmd+Shift+O` | `Ctrl+Shift+S` | search the project |
| `Cmd+Shift+F` | `Ctrl+Shift+Y` | fork the conversation |
| `Cmd+S` | `Ctrl+S` | save in the editor |

The file tree and search keys are in `keys.json` and `keys.windows.json`.

## Privacy

Mods run programs and work with your files. [ACCESS.md](ACCESS.md) lists what each one
reads, runs and sends. There is no telemetry. The status bar's usage limits are off by
default. They cover Claude, Codex and Antigravity; on macOS the Claude source reads
Claude Code's token from your Keychain and the Antigravity source runs your `agy`, so
read ACCESS.md before turning them on.

## Themes

Switch palettes in Settings > Look without changing the layout or its square corners.

- `DarkPhoenix-OLED`: pure black with amber highlights.
- `DarkPhoenix-night`: the original dimmed Advanced palette.
- `DarkPhoenix-green-night`: the old PA-Light Night palette with green highlights.
- `DarkPhoenix-day`: the light palette.

## Update and remove

To update a clone on `main`, run the following (`py` instead of `python3` on Windows):

```sh
git pull --ff-only
python3 install.py --update          # the plan
python3 install.py --update --apply
```

Package files you edited are not overwritten: the update stops before writing and names
them. Layout files are the exception, because Herdr stores panel sizes in them: if a
release changes a layout, the new one is installed and yours stays beside it as
`….json.before-update`.

Remove, after switching to another layout:

```sh
python3 install.py --uninstall --apply
```

`herdr-app check` can leave two generated files in each mod folder, and a later install
then stops there. What to do: [Uninstall](RECIPE.md#uninstall).

## More

[RECIPE.md](RECIPE.md) how it works · [APPEARANCE.md](APPEARANCE.md) fonts, colors, sizes ·
[VALIDATION.md](VALIDATION.md) what was checked · [CHANGELOG.md](CHANGELOG.md) ·
[PUBLISHING.md](PUBLISHING.md) development

Code under Apache-2.0; third-party material and mascots are in [NOTICE](NOTICE) and
`licenses/`. An unofficial community project, not affiliated with Herdr, Anthropic or
OpenAI.
