// Fake-but-plausible arguments for the demo simulator, modelled on the session in the reference video.
const files = [
  'crates/providers/src/roster.rs',
  'docs/user/providers-fx.md',
  'docs/user/providers-kiro.md',
  'reference/t3code/docs/user/cursor.md',
  'docs/user/providers-muse.md',
  'apps/web/src/pages/code/CodeInstallsPage.tsx',
  'apps/web/src/styles.css',
  'apps/server/src/provider/acp/AntigravityAcpSupport.ts',
  'apps/server/src/provider/ProviderStatusCache.ts',
  'packages/effect-acp/src/client.ts',
  'packages/acp-registry/src/schema.ts',
  'src/agent/market.rs',
  'src/agent/store.rs',
  'src/composer/gauge.rs',
  'src/agent/native.rs',
  'reference/t3code/apps/server/src/provider-v2/Adapters/ClaudeAdapterV2.ts',
  'reference/t3code/apps/server/src/provider-v2/Adapters/CodexAdapterV2.ts',
  'apps/web/src/components/ModelPicker.tsx',
  'apps/web/src/components/ProviderWizard.tsx',
  'apps/web/src/pricing/table.ts',
  'crates/mcp/src/health.rs',
  'crates/registry/src/lib.rs',
  'apps/web/src/components/ProgressBar.tsx',
  'docs/plan/t3-followups.md',
  'Cargo.toml',
  'package.json',
]

const greps = [
  'persistSession|settings · apps/web/src',
  'acp-registry · packages',
  'effect-acp · packages/effect-acp/src',
  'ProviderStatus · apps/server/src',
  'fn spawn_agent · crates',
  'TODO\\(t3\\) · .',
  'pricing · apps/web/src',
  'ManagedE · apps/server',
  'useModelPicker · apps/web/src',
  'export const .*Adapter · reference/t3code',
]

const dirs = ['packages', 'docs/user', '.', 'docs', 'Layers Services', 'apps/web/src', 'crates', 'reference/t3code']
const globs = ['**/*.json manifest*', 'components/settings/**', 'ordinal-mcp-registry/**', 'registry effect-acp', 'packages/provider-core/**', 'src/**/*.rs']
const py = [
  "for k,v in c['profile'].items(): print(k, v)",
  "print(json.dumps(c['bility'], indent=2))",
  'isinstance(d, dict) and print(d.keys())',
  "print('profile', len(x)) for x in a",
  "nts', d) for x in all_items",
]
const git = [
  'log --oneline -- *.ts :!*test*',
  "diff --stat --format=%s",
  'show --stat HEAD~3',
  'log -S Adapter --format=%h',
  'status --short',
  'blame -L 40,80 src/agent/store.rs',
]
const bash = [
  '2.output | tail -32',
  "jq '.providers[] | .id' registry.json",
  'cat .podresult/run1.txt',
  './scripts/screen-snap.png',
  "sed -n '1,80p' crates/mcp/src/health.rs",
  'wc -l apps/web/src/**/*.tsx',
]
const run = ['go vtsum dev --mine', 'bun run dev', 'cargo run -p cromma', 'just dev']
const web = ['t3 code provider settings', 'ACP agent client protocol spec', 'claude code hooks docs', 'cursor cli headless mode']
const urls = ['https://agentclientprotocol.com/protocol', 'https://docs.anthropic.com/claude-code', 'https://t3.codes/changelog']

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]

export function demoArg(toolId: string): { arg: string; file?: string } {
  switch (toolId) {
    case 'READ':
    case 'WRITE':
    case 'EDIT':
    case 'NOTEBOOK':
    case 'FORMAT':
    case 'DIFF': {
      const f = pick(files)
      return { arg: f, file: f }
    }
    case 'GREP':
      return { arg: pick(greps) }
    case 'LS':
      return { arg: pick(dirs) }
    case 'GLOB':
      return { arg: pick(globs) }
    case 'PYTHON':
      return { arg: pick(py) }
    case 'GIT':
      return { arg: 'git ' + pick(git) }
    case 'BASH':
      return { arg: pick(bash) }
    case 'RUN':
      return { arg: pick(run) }
    case 'DOCKER':
      return { arg: "docker ps --format '{{.Ports}}'" }
    case 'WEBSEARCH':
      return { arg: pick(web) }
    case 'WEBFETCH':
    case 'CURL':
      return { arg: pick(urls) }
    case 'TEST':
      return { arg: pick(['cargo test -p providers', 'bun test apps/web', 'pytest -q tests/']) }
    case 'LINT':
      return { arg: pick(['cargo clippy --all', 'bun run lint', 'tsc --noEmit']) }
    case 'NPM':
      return { arg: pick(['npm ls effect', 'npm view @effect/platform version']) }
    case 'CARGO':
      return { arg: pick(['cargo check -p registry', 'cargo build --release']) }
    case 'BUN':
      return { arg: pick(['bun install', 'bun run typecheck']) }
    case 'AGENT':
    case 'TASK':
      return { arg: pick(['Gap list: Cursor / Grok / Kiro', 'Gap list: docs & git history', 'Rewrite provider settings']) }
    case 'TODOWRITE':
      return { arg: `${3 + Math.floor(Math.random() * 9)} todos` }
    case 'PLAN':
      return { arg: 't3 follow-up plan (100+ items)' }
    default:
      return { arg: toolId.toLowerCase() + ' ' + pick(['list_tables', 'get_issue', 'query', 'search']) }
  }
}

/** The assistant message visible in the reference video's TUI pane, in English. */
export const DEMO_TRANSCRIPT = `…the root of the problem. Before, I worked from an outdated second-hand spec and only fixed the one spot you pointed at — I didn't proactively align everything else built on the same reference implementation. I've changed my approach and saved it to long-term memory.

**Eight workstreams running**
- Six read-only sweeps of t3, each producing a gap list:
  - Claude
  - Codex
  - Antigravity & generic ACP
  - Cursor / Grok / Kiro / fx / Muse
  - Pi / OpenCode / shared core
  - Docs, full git history & UI layer
- Two writing code: provider settings redone to match the latest t3 (smaller wizard, picker mid-states); pricing table copied wholesale from t3, plus repo-wide progress bars unified.

When the six lists come back I'll merge them into a t3 follow-up doc of at least 100 items, commit it to the repo, then dispatch the work item by item by priority.`

export const DEMO_SESSION_TITLE = 'Revert unauthorized changes'
