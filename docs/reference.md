# desk-look reference

**English** | [한국어](reference.ko.md)

Everything desk-look draws and every key, in full. For the short tour and the install command, see the [README](../README.md).

- [Commands](#commands)
- [The transcript](#the-transcript)
- [Around the prompt](#around-the-prompt)
- [Side panes](#side-panes)
- [Settings](#settings)
- [Behavior by environment](#behavior-by-environment)

## Commands

- `/desk-diff [file|branch|commits]`: Diff pane: uncommitted changes, the whole branch, or per commit
- `/desk-activity`: What ran this turn: time bars and the flow of Claude's notes and calls
- `/desk-tasks [number]`: Background tasks pane: agents, background shells, monitors, workflows, MCP tasks and scheduled wake-ups
- `/desk-pr`: The current branch's pull request or merge request, with a merge button
- `/desk-preview [file]`: Markdown preview pane: a document drawn like the transcript
- `/desk-context`: Context breakdown, what is loaded into it, how it filled this session, cache, cost and usage limits
- `/desk-sessions [number]`: Recent sessions by project, with search; switch to one
- `/desk-monitor`: CPU and memory graphs for each Claude session running on this machine (Linux)
- `/desk-fold`: Fold the open panes away to give the conversation the width; run it again to unfold them at the same scroll position
- `/desk-quote`: Put the text you selected in the conversation into the prompt as a `>` quote, to ask about it. If you were already writing, the quote goes above your draft (after any earlier quotes) and the caret stays where you were typing. In the prompt, `>` lines (typed, pasted or inserted) look like quotes: the mark dimmed, the text italic and muted
- `/desk-update`: Update desk-look, and desk-asana, desk-slack, desk-plan and desk-review if installed, to the latest version

The pane commands run at once even while Claude is working: they open the pane without queueing or stopping the turn.

All but `/desk-update` work only in the terminal: under `claude -p`, the Agent SDK, Desktop's Code tab, VS Code and Remote Control they are not listed, and typing one says it isn't available there.

## The transcript

![desk-look in the Claude Code terminal: a prompt band, folded tool calls, a markdown table, a mermaid flowchart, a note box and the edited-files card](screenshot.png)

Each item reads terminal default → desk-look.

- **Your prompt**: A line starting with `>` → A full-width band tinted with the theme's accent color, with an accent bar at its left edge. When the theme has no accent color it is a gray bubble (a pill for one line, a box with rounded corners for several), left (default) or right. Pasted images show as thumbnails above it (or only below it, where Claude Code draws its own), and long pasted text as a one-line `❐ Pasted text · N lines` chip that unfolds when clicked
- **Answers**: `●` bullet + engine markdown → A markdown renderer in the desktop prose style. File paths Claude names (`src/app.ts:20`, with or without backticks) open that file at that line beside the conversation when you click them, by Claude Code's own rules: fullscreen, a terminal 110 columns or wider, inside a git repository, not in VS Code. A bare name such as `NOTES.md` is a link only in backticks and only when the file exists. The path at the top of an expanded file row works the same way, and so do paths in a plan, in an agent's report and in an agent's transcript. Text is read by the parser Claude Code itself uses, so line breaks, images, long addresses and nested emphasis come out as they do there
- **Tables**: Grid tables → Full-width tables in a rounded box with a bold header and one rule under it. Rows of one line sit directly under each other; when a row wraps, rows are split by a dotted line
- **mermaid**: Code block → Box diagrams ([lovely-mermaid](https://github.com/xl0/lovely-mermaid)) with arrowheads that touch the boxes
- **`> [!NOTE]` alerts**: Blockquote → A box with a border colored by alert type
- **Code blocks**: No way to copy → A box as wide as its longest line, with a dimmed `⧉ copy` button beside its top-right corner (always there, no hover); click to copy the same way `/copy` does
- **Tool calls**: One row per call + a result block → Consecutive calls fold into one line, `Ran 2 commands, edited a file +3 −1 ›`, that expands on click. Calls a permission rule or the permission mode blocked count as `· 2 not run`, not as failed, also after you resume the session (a call a PreToolUse hook blocked reads as failed). Expanded, edit diffs show right away (file line numbers, three lines of context), in the desktop diff style when the terminal theme is known. The ctrl+o transcript keeps the engine's full rows
- **Subagents**: One `Ran an agent` line; notifications and messages only expand with ctrl+o → A card per agent (type and description; tool count, tokens, time and changed lines; click for the result). Background notifications read `✓ description completed · 5s ›`: click one for that task's details in `/desk-tasks` (an agent's final answer, such as what `/code-review` reported, or a shell's or monitor's output; in a resumed session that goes for agents, while old shells and monitors stay plain text); click an agent message `◆ name first line ›` to expand it in place. When a turn ends waiting on background agents, a row per agent under `Waiting for N background agents to finish`, `··· type description ›` (its status once it ends); click it for that agent in `/desk-tasks`. A page read by the `web-fetch` agent is not a card but one folded line like any other tool, `Fetched https://…`, as in Claude Code
- **Plan (ExitPlanMode)**: Folded into one line with other tools → A card of its own, `◇ Plan Approved` (it also shows waiting, rejected and interrupted), with the plan as markdown. A long plan shows its start and expands with `Show all`. The approval itself stays the engine's dialog; [desk-plan](../desk-plan/README.md) asks it in a card above the prompt instead, with the plan in desk-look's preview pane
- **Questions (AskUserQuestion)**: A list under the prompt → A question card right above the prompt. With an empty prompt, pick by number alone (`1`-`8` options, `0` submit, `9` the default dialog); multi-select with ☐/☑; `Other` takes two clicks to type (the first selects the row), in a field that grows to four lines; hover an option for its preview. A notification goes out when the card opens, as the engine dialog does (`preferredNotifChannel`). The transcript records `Asked question → answer`
- **End of turn**: A duration line → A card of the files edited that turn, `Edited N files +N −M` (click a file row to open the `/desk-diff` pane at that file), and `⧉ copy` at the right edge to copy the answer, with `❝ quote` beside it to put that answer into the prompt as a quote (only the part you selected, if you selected text in it) and `✎ comment` to comment on its lines: the answer opens in the preview pane, where you press the `✎` beside a paragraph, and the comments go to Claude with your next prompt. The card and its buttons come back when you continue or resume the session, and so do line comments you had not sent yet
- **Command output**: Plain text → Output with tables, headings, code or quotes renders as markdown, like an answer

![A question card above the prompt: numbered options, Other, and the default dialog](ask.png)

## Around the prompt

Each item reads terminal default → desk-look.

- **Chin band**: A rounded gray band like the chin under the desktop prompt: `repo  branch` on the left, `+N −M` on the right (click it for the `/desk-diff` pane), and `✎ N` while diff line comments wait for your next prompt
- **PR chip**: The current branch's pull request: `#12 ✓ 5/5`, `✗ 1` failing, `● 3/5` running, `◆ 2` unresolved review threads. GitLab merge requests show as `!7` with pipeline jobs and unresolved discussions. Click it for the `/desk-pr` pane
- **Context chip**: Once context passes half, `◑ 62%` (caution color from 75%, warning color from 90%). Click it for the `/desk-context` pane
- **Tasks chip**: `1 shell still running` → While background tasks run, `⋯ 2`. Click it for the `/desk-tasks` pane
- **Progress band**: Nothing while you wait → Two lines above the prompt while a turn runs. The upper line is the current step: the task list from `TodoWrite` or `TaskCreate` (`✓ 2  ◉ Verifying 8m 2s  ○ Clean up +1   2/5`), or, where Claude Code leaves those tools out (Claude 5 models), the first sentence Claude wrote before its latest tool call (`✓ 2  ◉ Now running it on .12.   step 3`). The lower line is what runs now: the tool call and its time and, for a shell command, the program it started and its CPU (`▶ Verify cursor reads · 8m 2s · java 97%`; Linux), or `Responding` while Claude writes. When that program has used no CPU and no I/O for 3 minutes, `! no change 3m 10s` (network clients like `ssh` show it dim, since the remote may be working). Click the lower line for `/desk-activity`. The lower line appears after 10 seconds or as soon as the upper line has a step, and when the turn ends the lower line folds while the upper line stays 30 seconds with its last step marked done (`bandAfterTurn`; ✕ closes it); a longer turn leaves a dim `3 commands (1 failed) · 2 agents · tasks 5/5` under its end-of-turn line
- **Progress**: `✻ Simmering… (12s · ↓ 300 tokens)` → `●·· Running…  2m 29s · high` (a word that matches the work, clay-colored dots, and the effort level in force: one you change mid-task shows from your next message, when the model applies it)
- **Mode indicator**: Dim text at the bottom right of the prompt → A pill chip (with the omarchy theme)
- **Hint line**: `? for shortcuts` → While a question card is open, ends with the keys that answer it (`pick by number · 9 default dialog · Esc cancel`). When the band above the prompt is folded (`ctrl+x ctrl+a` or `[-]`), the engine hides the card with it, so the hint then starts with `hidden? ctrl+x ctrl+a`, even after you type in the prompt

## Side panes

Each pane opens on the right of the terminal, next to the transcript.

### `/desk-diff [file]`: diffs

![The /desk-diff pane in Branch scope: files folded or expanded, with syntax and word highlighting](diff.png)

Per-file diffs in three scopes, like the desktop diff panel:

- With more than one repository, a row of repository tabs sits on top (`▣ app  ▢ lib`): the one the session is in, those added with `/add-dir`, and, when the session folder is not a repository itself, the repositories right under it. Scopes, `Revert` and line comments work on the repository you picked
- `Uncommitted`, `Branch` (the whole branch since it left the base branch, via `merge-base`) and `Commits` (click a commit to expand its diff)
- Give a file name (the end of the path is enough) to scroll to it, or `branch` / `commits` to open in that scope
- The pane opens as a folded list of files. Click a file's header row to unfold its diff and scroll to it; the file that was open folds, so one file is open at a time. Click it again to fold it. `z` unfolds or folds them all for reading every change in one scroll (in `Commits`, every commit and its files at once; several commits can stay open)
- `r` reads the diff again
- `n` / `p` go to the next or previous file: with one file open, they open that file (folding the current one); with several open (after `z`), they scroll to its header
- `w` wraps lines: a line wider than the pane continues on the rows below (the line number only on the first, up to 10 rows a line). Press it again to cut lines at the edge. Needs a known theme
- `f` opens a file filter above the list: type parts of a path (separated by spaces, all must match) to keep only matching files, and Enter opens the first. `✕` clears and closes it
- In `Branch` and `Commits`, click `vs <base> ⌄` (`v`) to pick the base from the most recently committed local and remote branches, or `auto` to go back to the detected one (the PR's base, origin's default branch, then main, master or develop)
- Click `N unmodified lines` to show those lines in place, read from the file as it is now (in `Commits`, from that commit)
- Uncommitted files have `Revert`: press it twice within 5 seconds to `git restore` (not offered for new files)
- Drawn like the desktop diff panel when the terminal theme is known (Omarchy): a header band per file, full-width green and red rows with a colored edge, one line-number column, syntax colors on removed lines too, changed words in a darker tint, and unchanged stretches as `N unmodified lines`. Only the rows near the visible part are drawn, so a diff of thousands of lines scrolls as fast as a short one. Edits made this session outside git are grouped under `Edited this session, outside git` (click it to fold the group), each edit on its own, split by `· next edit`. Without a known theme, the engine's diff is used as before
- Line comments, like the desktop diff panel's: click a line number to open a comment field under it, click another line number in the same file to make it a range, and press Enter to keep the comment (it can run over several lines: type a new line as in the prompt). Kept comments stay under their lines (`✕` removes one) and as a `✎ N` chip in the chin band, and go with your next prompt as context Claude reads (the file and lines, the lines themselves, and your comment), then clear. What you sent stays under that prompt in the conversation: `✎ PLAN.md:7  why?`, or `✎ 3 line comments ›` to press open. Slash commands don't take them. Needs a known theme, like the drawing above

![Line comments in /desk-diff: a kept comment on lines 19–20, an open comment field on line 12, picked line numbers in blue](comments.png)

### `/desk-activity`: what ran this turn

Opened with `/desk-activity` or by clicking the lower line of the progress band. It shows the current turn, or the last one once it ends (a turn that only answers a background-task notice keeps the one before):

- **Time bars**: one for the main conversation, one per agent that ran during or after the turn (including one you start yourself after it, like `/code-review`) and one for its background shells, across the turn (and on until those have finished): `░` explore, `▓` edit, `▒` test (short events, drawn over a long command), `━` command or agent (colored apart), `─` Claude responding. A minute or more when nothing ran folds into one `┆` column, with the folded time at the end of the legend
- **Flow**: Claude's notes (`◉`, the first sentence before its calls) and its calls in order, with the time since the turn began: reads and searches folded into one line (`Read 6 · Grep 3`), edits per file with `+N −M`, commands and tests with `✓`, `✗` or `▶` (running) and their time
- **Agents** and **Background**: what the turn started, with status, tool uses and time; a running background shell shows the last line of its output. Click an agent to unfold its own calls below it (`▸`/`▾`), in the same form as the flow; `View transcript` at the end of the row, or a click on a shell, opens it in `/desk-tasks`
- **Advisor** (Claude Code's experimental `/advisor`): each consult is a `┅` span on the main bar and a flow row with the advisor model, the tokens it read and wrote and its time (`✓ advisor Fable 5.1 · read 66.2k · wrote 262 · 6s`), or `✗` and the error code. The advice itself never reaches Claude Code, so it isn't shown. desk-look reads this from the session transcript, only while `/advisor` is on and this pane is open, and only the bytes added since the last read. A consult shows once its step has finished

### `/desk-tasks [number]`: background tasks

![The /desk-tasks pane: a running agent (fetching), monitor and background shell, and a finished shell under Done](tasks.png)

Like the desktop's Background tasks: this session's agents, background shells (`run_in_background`, Ctrl+B or a timed-out command) and monitors, under `Running` and `Done`.

- Workflows and MCP tasks are listed while they run, and wake-ups Claude scheduled (`CronCreate`, `ScheduleWakeup`, `/loop`) sit under Scheduled with when they fire; press `■ Stop` twice to remove one. Claude Code tells a mod about these only when a turn ends, so one started mid-turn shows up at the end of that turn
- **Agents** show their model, tokens, tool uses and what they are doing now (`Fetching`). `View transcript` shows the prompt, their messages, their tool calls folded as in the transcript, and their report. `Open in main view` puts the agent's full transcript in the main view, where your next prompt goes to that agent; the card of the agent in view reads `◉ In view`, and `‹ Main conversation` goes back
- **Shells and monitors** show their command. `View details` shows status, runtime, the result line and the end of the output (once it finishes)
- `■ Stop` stops a running task after a second press within 5 seconds
- `z` folds `Done`, `c` clears finished tasks from the list, `Remove` clears one
- In a session you resumed, agents that finished before are folded under `Earlier in this session`, as in `/tasks`, with their transcripts
- Click a card or give its number to open it; `‹ Back` (`b`), at the top and again at the bottom of the details, goes back to the list

### `/desk-pr`: pull request

The current branch's PR (GitHub, through `gh`) or MR (GitLab, through `glab`):

- State, `base ← head`, `+N −M`, review decision and merge state
- Failing and running checks (passing ones folded) and unresolved review threads
- `Hand to Claude` next to a failing check or a review thread fills the prompt with it
- `Merge` merges it after a second press within 5 seconds, only at the head commit the pane showed (a newer push makes the merge fail). While checks are still running it reads `Merge when pipeline succeeds` (GitLab) or `Merge when checks pass` (GitHub) and sets auto-merge instead. It shows only on an open, non-draft PR with no failing checks that the host reports as mergeable. The merge method is the repository's: GitLab follows the MR's squash setting; GitHub uses merge, else squash, else rebase, whichever the repository allows. The remote source branch is deleted (on GitHub, after an auto-merge only if the repository deletes head branches); the local branch is left alone
- `r` reads the PR again
- Nothing else is changed: no approvals, comments or `Ready for review`

### Asana, Slack and plan approval: separate plugins

Since 0.55.0 the Asana and Slack panes are their own plugins in this marketplace. desk-look works with or without them; with them, `/desk-fold` folds their panes too, they follow desk-look's language, and desk-slack's unread count shows as the `✉ N` chip in desk-look's band.

- [desk-asana](../desk-asana/README.md): `/desk-asana`, your Asana tasks, a search across the workspace and your projects' tasks by section, with details, comments, creating and editing tasks
- [desk-slack](../desk-slack/README.md): `/desk-slack`, the Slack DMs and group DMs sent to you as conversations, replying, and a notification when a new one arrives

Coming from an earlier desk-look: install the one you use ([More plugins](../README.md#more-plugins-from-the-same-marketplace)), and if you had set an Asana personal access token, set it again under `/plugin configure desk-asana@cc-desktop-mod`. desk-look shows this once when it finds an Asana or Slack MCP server without the plugin.

Since 0.69.0 the plan card is its own plugin too, [desk-plan](../desk-plan/README.md). It answers Claude Code's permission dialog for you, which a plugin in the Claude plugin directory may not do, so it moved out to keep desk-look listable there. desk-plan needs desk-look: it draws the card in desk-look's band and opens the plan in desk-look's preview pane. Without it, `ExitPlanMode` asks in the engine dialog. If you used the plan card, install desk-plan ([More plugins](../README.md#more-plugins-from-the-same-marketplace)); its notification setting is `notify` under `/plugin configure desk-plan@cc-desktop-mod`.

The Asana and Slack panes need no `permissions.allow` rules: since Claude Code 2.1.321 a plugin's own MCP calls run without a permission prompt (deny rules still apply). desk-grant, which allowed those calls before, is no longer needed; remove it with `/plugin uninstall desk-grant@cc-desktop-mod`.

### `/desk-preview [file]`: Markdown preview

![The /desk-preview pane: a front matter box, a warning box, a table and a mermaid flowchart](preview.png)

- Draws a Markdown document with the transcript's own renderer: bordered tables, mermaid diagrams, alert boxes, code blocks with `⧉ copy`. Headings are set apart (`#` in the accent color, `#` and `##` underlined), and YAML front matter becomes a small key/value box at the top
- Opens three ways: the `◫ preview` chip at the end of a tool line that wrote or edited a `.md` file (a folded group line names the file, `◫ NOTES.md`), the `◫` right after a `.md` file name in the end-of-turn card, and `/desk-preview <file>` (no file reopens the last one)
- A document Claude writes in a turn opens by itself when the turn ends, not while it is still being written. Files under a `.claude/` folder (memory, plans, skills) never open by themselves; `previewAutoOpen` turns this off
- Follows the document: later writes and edits reload it. `r` reloads by hand, `d` opens the document in the diff pane, `w` gives the preview the whole terminal window in fullscreen mode (`w` or Esc goes back to the side), `o` opens it in your default browser. The page is written to a temporary folder (`/tmp/claude-<uid>/desk-look/`), relative images and links resolve against the document's folder, and mermaid diagrams render when online
- Comment on it: point at a paragraph, heading, list item, table, code block or quote, press the `✎` that appears beside it, write, Enter. `c` switches to numbered source lines for an exact line or a range. Both show the same comments
- Long documents stay light to scroll: only what is near the window is drawn
- Claude can open it too (the `preview` tool), for example when asked to show a README
- Documents over 90,000 characters are drawn up to that point, with a note. The desktop app keeps its own Markdown

### `/desk-context`: context and usage

<img src="context.png" alt="The /desk-context pane: a context bar in category colors, per-category bars, what is loaded into the context, a graph of this session with a compaction marker, cache, cost and usage limits" width="540">

Replaces the `/context` grid:

- A context bar in the categories' own colors, free space as a thin line and the auto-compact buffer dashed (tokens / window, the auto-compact point)
- A per-category breakdown, the same categories as `/context`, each with a bar (a local estimate, so no API requests)
- What is loaded into the context, each group folded until clicked: MCP tools by server (with how many load on demand), memory files, the skill listing (how many of the session's skills it lists) and custom agents, each with its tokens
- This session: how full the context was at the end of each turn, the axis scaled to the highest point, `┈` at the auto-compact height and `▲` where the conversation was compacted. The graph keeps what the turns already read for the context chip and asks nothing more. It goes on where it was when you resume a session (up to the last 60 turns), and its title says since when
- Cache: how the last turn's input split between read from cache, written to cache and new, and the share read from cache over the turns in the graph; until what time the cache stays warm and how many tokens the next message caches again once it is cold, with the likely cause of the last miss
- Cost: the session cost, a bar per turn and the last turn's cost
- The usage limits the account reports (7-day, and 5-hour on plans that still have one) with time until reset
- The breakdown and what is loaded are calculated when the pane opens and on `↻` (`r`). The session graph, cache, cost and limits update after each turn from what the turn end already reads, so an open pane adds no calculation per turn and a closed one does nothing

### `/desk-sessions [number]`: recent sessions

Recent sessions grouped by project, with a search box at the top (title and folder; Enter opens the first result). Only the current folder's group starts expanded: click a group's header to expand or collapse it, or press `z` to collapse or expand them all; a search expands everything. `f` moves to the search box and `r` refreshes. Sessions that are open right now carry a chip at the end of the row, read from `claude agents --json`: `background` (idle), `working`, `needs input` for background sessions, and `open elsewhere` for a session open in another terminal.

Click a row or give its number:

- **A session in the same folder**: the current window switches to that session right away (runs `/resume <id>`). If running it is blocked, the command is placed in the prompt; press Enter.
- **A session in another folder**: the current window moves to that folder (`/cd`) and switches to it. If running the commands is blocked, `cd <folder> && claude --resume <id>` is copied to the clipboard (`wl-copy`).
- **A running background session**: stops it with `claude stop <id>` (its conversation is kept), then switches to it as above. If it is working, the first press asks you to press again, because stopping cuts its turn short.
- **A session open in another terminal**: inside [herdr](https://herdr.dev), switches herdr to the tab where it is open; elsewhere only a notice, continue it in that window.

### `/desk-monitor`: CPU and memory per session

Every Claude session running on this machine, this one first (`●`) and the others in the order they started, each with its state (`working`, `needs input`, `idle`):

- CPU: the session's process and everything under it (MCP servers, the shells and commands its tools started, including ones that already ended), as a two-row line graph and the latest value. Above 100% means more than one core
- Memory: the same processes' resident memory as a one-row graph, and below it the `claude` process alone and how many processes there are
- All sessions share one scale so their heights compare; the header gives the totals and the top of each graph. The graphs cover the last 4 minutes

It measures every 2 seconds, and only while the pane is drawn: closed, folded or behind another tab it stops and drops what it measured, so it starts over each time you open it. Click a session's name to go to the herdr tab where it is open (it never stops a background session). Linux only, since it reads `/proc`.

---

Tool lines, agent cards, agent messages, background task cards, session rows, question options, the context, PR and tasks chips, commit rows, and file rows in the end-of-turn card and the diff pane are buttons across the whole row, so clicking the description or the `›` works too.

## Settings

Search for `desk-look` in `/config` to find these options.

- `language`: `auto` (default), `en`, `ko`. Language of the mod's own labels, panes, toasts and the text it puts in the prompt. `auto` follows Claude Code's `language` in `/config` when the session starts: Korean when it names Korean, English otherwise
- `bubbleSide`: `left` (default), `right`. Where your prompt bubble sits (thumbnails and paste chips follow it; the accent band always spans the width). The attachment lines the engine draws under the bubble (`└ 1 skill available` and so on) can't be moved by a plugin and always sit on the left, so `left` keeps them aligned. `right` is like the desktop app
- `askNotify`: `on` (default), `off`. Notify when a question card opens. The engine dialog notifies when it opens, but the engine sends nothing while the card is showing, so the card sends it itself
- `prBar`: `on` (default), `off`. The PR chip next to the band. It reads the current branch's PR with `gh` (GitHub) or `glab` (GitLab) at session start and after each turn, at most once every 30 seconds, and, while a check (GitLab: a pipeline job) of an open PR is still running, between turns too: every 15 seconds, doubling up to every 2 minutes while nothing changes (a check that never reports, such as one waiting for a runner, would otherwise keep asking); without either tool, or in a repository on neither host, it stays hidden and is not asked again for that branch; network errors are retried after the next turn. `/desk-pr` opens regardless of this setting
- `previewAutoOpen`: `on` (default), `off`. Open a Markdown document Claude writes in the preview pane when the turn ends. `off` leaves it to the `◫` chips and `/desk-preview`
- `replyInBlocks`: `on` (default), `off`. Show Claude's reply a block at a time instead of a few lines every tenth of a second: the text before a tool call comes out with the call, and the answer at the end of a turn comes out whole. While it waits, the spinner shows how many lines it holds. A block taller than the screen comes out whole too, so the view ends at its end: scroll up to read its start. Pressing Esc still shows what was held. Holding slows the reply stream itself, which Remote Control clients (the Claude app, claude.ai/code) receive too, so when your last prompt came from the app the reply streams as usual, to keep the app's smooth text
- `contextChip`: `auto` (default), `always`, `off`. The context chip next to the band above the prompt. `auto` shows it only from 50% (a status line or another plugin often shows context all the time already), `always` always shows it, `off` hides it. The `/desk-context` pane opens regardless of this setting
- `bandAfterTurn`: `off`, `10`, `30` (default), `60`, `keep`. Seconds the progress band above the prompt stays once the turn ends, with its last step marked done; ✕ at its end closes it early. `off` folds it as soon as the turn ends, `keep` leaves it until you close it or the next turn starts

## Behavior by environment

- **Colors**: uses engine theme keys (`text`, `inactive`, `claude` …), so both light and dark themes are followed.
- **Bubble fill**: drawn only when the [omarchy](https://omarchy.org) theme (`~/.local/state/omarchy/current/theme/colors.toml`) can be read; a theme change is picked up within 3 seconds. Elsewhere the bubble is a rounded border. The rounded ends use Nerd Font half-circle glyphs and Symbols for Legacy Computing blocks; where the terminal draws images (see below), the corners of a multi-line bubble are small images instead, so they come out properly round. The chin band above the prompt works the same way: without the theme it draws only the chips, with no gray band. The `/desk-*` panes take the same gray as their background. Inside tmux, which draws 256 colors, the gray is the nearest gray of the 256-color palette, so a dark theme's bubble doesn't turn light. Your prompt is a full-width band that mixes the theme's `accent` color into the background (12% on light themes, 22% on dark ones), with an accent bar at its left edge, so it stands apart from the gray of command rows, code blocks and the chin band and from inline code chips; a theme without `accent`, and tmux's 256 colors, keep the gray bubble.
- **Image thumbnails and round bubble corners**: under fullscreen rendering in kitty and Ghostty (inside tmux too), and in iTerm2 3.7.9 or later outside tmux, Claude Code draws the thumbnails itself on its `└ [Image #N]` line, so desk-look leaves them out. Where Claude Code does not (`CLAUDE_CODE_IMAGE_THUMBNAILS=0`, another provider such as Bedrock or Vertex, or telemetry or feature flags turned off), desk-look draws them above the bubble. Its own pictures are drawn in kitty and Ghostty, and in iTerm2 3.5 or later under fullscreen rendering (a pasted image over 2 MiB stays as `[Image #N]` there). Inside tmux 3.3 or later they are drawn when tmux is attached from one of those terminals (kitty 0.28 or later) with `tmux set -g allow-passthrough on` and `tmux set -g focus-events on`, as Claude Code itself requires (a pasted image over 2 MiB stays as `[Image #N]` there too); not inside zellij. Inside herdr they need both `kitty_graphics = true` under `[experimental]` in herdr's `config.toml` and `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` for Claude Code, which otherwise asks the terminal's name and gets herdr's.
- **Question card** (and desk-plan's plan card): used only in sessions with a single terminal attached. Which one opens follows where you typed your last message: from the terminal, the card, and it stays until you answer; from the Claude app (Remote Control) or from a phone through [collie](https://github.com/AltanS/collie) in a herdr pane, the engine's default dialog, so you can answer there. A question asked while you are away from the terminal therefore does not reach the app until you send a message from it. Esc stops the turn, so it also cancels the question.
- **Diff colors in 256-color terminals**: the blended row and word tints are used only when `COLORTERM` is `truecolor` or `24bit` outside tmux. Elsewhere (tmux turns the engine's colors down to 256) the diff uses colors from the xterm 256-color palette, so changed words still stand out from their row.
- **Links**: URLs in backticks are links too. A link whose text is the URL itself and runs over 40 columns is drawn shorter (without `https://`, then with the middle cut to `…`) so it stays on one line and all of it is clickable; it still goes to the full address. Inside a multiplexer that doesn't pass OSC 8 hyperlinks through, the URL is appended dimly after the name.
