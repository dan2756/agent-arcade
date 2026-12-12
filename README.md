# CrommaCode

A recreation of the CrommaCode screen recording: a desktop-style shell for Claude Code that turns every tool call your agents make into a game.

```
npm install
npm test
npm run dev      # http://localhost:5173 — demo stream + live transcripts
npm run build && npm start   # production build on http://localhost:4317
```

## What's in it

**From the video**
- Shell: projects sidebar with the active session (time, tokens, agents, swarm bees), file tree, Stats / Evolve / Settings, Log in, Update; top bar (Games · Files · Swarm · Traces · Leaderboard); Claude pane (TUI / GUI, transcript, background agents, `/goal`, permission mode, agent list) and a `bun run dev` log.
- Status line (AGENT · TOOLS · CALLS · FILES · EDITS · THINKING · OUTPUT) and the four cards: tool stream, call rate / 15 s, token flow, tool × time.
- Five game modes driven by 29 tool slots (S01/29 … S29/29): **Westworld** (drum of tool cards feeding a sight-glass and flask), **Loom** (each call weaves a pick), **Factory** (crates on a conveyor), **Chips** (each call is a card; chips × mult), **Rhythm** (calls become notes on a highway).
- Sponsor slots (invented house ads).

**Our additions**
- **Live mode** (`L` or the Demo/Live switch): streams real tool calls from Claude Code transcripts in `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`). Bash commands are classified into Git, Python, Docker, Npm, Cargo, Test, Lint and other slots.
- **AI Dev Brawl** and **Ladder**: the two modes locked in the video. They unlock after 150 and 400 calls.
- Levels and XP, 16 achievements, personal bests (saved in localStorage).
- Rhythm **Play** mode: hit the notes yourself with D F J K.
- The Files, Swarm, Traces and Leaderboard pages.
- **Code Rot** page (`?page=rot`): scans the project for decay and ranks files by rot points. It finds files nothing imports, unused `package.json` dependencies, files left untouched while the rest of the project moved on (git history, else file dates), copy-pasted blocks, TODO/FIXME/HACK notes, commented-out code, silenced checks (`@ts-ignore`, `eslint-disable`, `noqa`…), stray `console.log`/`debugger`, `any` types and very long files. It gives an A–F health grade. Demo mode scans this app's own code; Live mode scans the selected session's project folder and rescans after agents edit files. Each finding links to the line in VS Code.
- Pause, speed (0.5×–4×), call blips (sound), keyboard shortcuts (`?`).

URL helpers: `?mode=loom`, `?page=traces`, `?page=rot`, `?mode=brawl&unlocked`, `?source=live`.
