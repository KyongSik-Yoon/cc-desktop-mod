# desk-plan: plan approval in a card

**English** | [한국어](README.ko.md)

desk-plan is a Claude Code plugin (mod) that asks for plan approval (`ExitPlanMode`) in a card above the prompt instead of the engine's full-screen dialog, so the plan opens in a side pane you can read while you decide. It comes from the same marketplace as [desk-look](../README.md) and needs it: the card sits in desk-look's band and the plan opens in desk-look's preview pane.

Until 0.68.6 the card was part of desk-look. It answers Claude Code's permission dialog for you, which a plugin listed in the Claude plugin directory may not do, so it moved here to keep desk-look listable. desk-plan itself is not submitted to the directory.

## Install

At the prompt of a Claude Code terminal session (desk-look comes along if it is not installed yet):

```
/plugin install desk-plan@cc-desktop-mod
```

It follows the latest Claude Code release, like desk-look. desk-look's `/desk-update` updates it too.

## The plan card

When Claude calls `ExitPlanMode` with a plan file (`~/.claude/plans/`), the card shows the plan's title and the plan opens in desk-look's preview pane. With an empty prompt:

- `1` approves. Claude Code returns to the mode you were in before plan mode, as the dialog's first choice does
- `2` opens the plan in the pane and moves the focus there
- Click `Changes` or press `ctrl+x tab`, write what to change and press Enter: Claude stays in plan mode, revises the plan and asks again
- Comment on plan lines: in the pane point at a paragraph or list item, press the `✎` that appears beside it, write, Enter (`c` shows numbered source lines for an exact line or a range). `3` then sends the comments, each with its line numbers and the lines it points at, plus anything written in `Changes`. Comments left when you approve go with your next prompt instead
- `9` hands it to the engine dialog, for its other choices (such as approving with manual edits). `Close` refuses the plan without changes; Esc stops the turn, which cancels it

While the card is open it takes desk-look's band, the progress band under the spinner hides, and the hint line ends with the keys that answer it. A notification goes out when it opens (`notify`), because the engine sends none while the card stands in for its dialog.

The card is used only in sessions with a single terminal attached, and follows where you typed your last message, as desk-look's question card does: from the terminal, the card; from the Claude app (Remote Control) or from a phone through collie, the engine dialog, so you can answer there. Without a plan file, or while desk-look's question card is open, the engine dialog opens too.

## Settings

`/plugin configure desk-plan@cc-desktop-mod`:

- `language`: `auto` (default), `en`, `ko`. `auto` follows desk-look's language
- `notify`: `on` (default), `off`. Notify when the plan card opens (desk-look's `askNotify` covers only its question card now)

## What it runs and reads

- `mktemp -d`, `mkfifo`, `cat` and `tee`: the card waits for your answer on a named pipe in a temporary folder (`cat` reads it, the card's buttons write the answer with `tee`). Afterwards it removes the pipe and the folder with `$.fs.remove`, not a command. The wait runs inside `card_wait`, a tool desk-plan registers for itself and the `ExitPlanMode` hook calls with `$.tool.call`: Claude Code skips a `classic.PreToolUse` hook whose own waits pass 20 minutes, and a plugin's own tool has no such limit
- While the card waits it writes a small marker file, `$XDG_RUNTIME_DIR/desk-look/waiting/<session id>.json` (`$TMPDIR/…` when that isn't set, as on macOS), and removes it with `$.fs.remove` when you answer. Other tools on this computer can read it to tell that the session is waiting for you: `{ v, kind: "ask" | "plan", sessionId, fifo, since, pid?, pane?, socket? }`, where `pid` is the Claude Code process and `pane` and `socket` are herdr's `HERDR_PANE_ID` and `HERDR_SOCKET_PATH`. A session that was killed can't remove its marker, so a reader should trust one only while the process `pid` is alive and its `fifo` still exists. If the file can't be written the card works the same without it. For `kind: "plan"`, another tool may answer the card by writing one JSON object to `fifo` in a single write: `{"kind":"approve"}`, `{"kind":"revise","text":"…"}` (sends `text` back as what to change, as if typed into the card), `{"kind":"engine"}` (opens the engine dialog), `{"kind":"dismiss"}` or `{"kind":"cancel"}`. An answer the card can't read opens the engine dialog instead of cancelling, so you can still answer in the terminal. This answer format is part of marker `v: 1`; changing it raises `v`
- Reads session state files (`~/.claude/sessions`) to see whether Remote Control is attached, and desk-look's values: its language, whether its question card is open, and where your last prompt came from
- Sends nothing over the network

## Hooks

- `classic.PreToolUse` (`ExitPlanMode` only): shows the card and waits. Approving returns the call's own input with `allow`, so Claude Code runs the tool and leaves plan mode as its dialog would. Asking for changes or `Close` refuses the call with a reason for Claude; `9` passes it on with `next(e)` to the engine dialog
- `ui.render` (`AbovePrompt`, `PromptHint`): draws the card and the hint keys while the card is open, and passes everything else on
- `tool.call` (desk-plan's own `card_wait` only): waits for the answer of the plan card that is open, and refuses the call when none is (the tool is the card's, not Claude's)
- `session.start`, `state.set` (desk-look's `lang`): register `card_wait` and follow desk-look's language

## License

MIT
