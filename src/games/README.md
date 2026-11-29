# Game modes

Each mode is a default-exported component in `src/games/<Mode>.tsx`, lazy-loaded by `src/games/index.ts`.
It renders inside `.stage` (dotted paper background) and must fill it: root element `position: absolute; inset: 0`.
The mode bar floats over the top ~52px of the stage, and toasts over the bottom-right — keep essentials out of those spots.

## Data
- `engine` (singleton, `src/engine/engine.ts`)
  - `useOnCall(cb)` / `engine.onCall(cb)` → fires once per new tool call `{ id, t, toolId, agentId, arg, file?, tokens }`. Wrap `cb` in `useCallback`.
  - `useEngine()` → re-renders ~8×/s; read `engine.stats(toolId)` (`count`, `lastAt`, `recent[]`), `engine.recentCalls(n)`, `engine.calls`, `engine.agents`, `engine.totals`, `engine.paused`.
  - `engine.award(achievementId)` (ids in `src/engine/achievements.ts`), `engine.recordBest(key, value)`, `engine.best[key]`, `engine.toast(title, body)`.
- `src/engine/tools.ts` → `TOOLS` (29 slots, `id`, `label`, `slot`, `color`, `icon`), `tool(id)`, `slotLabel(t)` → `"S03/29"`.

## Shared UI
- `SlotRing` (`src/ui/SlotRing.tsx`): the 29-slot dial; rotates so `activeToolId` sits at `focusDeg`. Also exports `polar`, `sector`, `useTweenedAngle`.
- `Sponsor` (`src/ui/Sponsor.tsx`): sponsor slot, `variant="tile" | "poster"`.
- `ToolIcon`, `useSize`, `sound.blip(slot)`, `format.ts` (`compact`, `ago`, `duration`, `tail`, `pad2`).

## Performance
Calls arrive at ~3–8/s (faster at 2×/4× speed). Animate with refs + `requestAnimationFrame`, CSS transforms, or a `<canvas>`;
don't re-render hundreds of React nodes per frame. Cap any growing arrays.
