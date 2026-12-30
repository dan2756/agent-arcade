// The 29 tool slots (S01/29 … S29/29) shared by every game mode.
export type IconName =
  | 'git' | 'file' | 'search' | 'folder' | 'python' | 'write' | 'edit' | 'lint' | 'test' | 'run'
  | 'terminal' | 'glob' | 'database' | 'agent' | 'todo' | 'globe' | 'download' | 'docker' | 'plug'
  | 'package' | 'box' | 'zap' | 'link' | 'notebook' | 'task' | 'plan' | 'github' | 'format' | 'diff'

export interface ToolDef {
  /** Stable id, e.g. "READ". */
  id: string
  /** Title-case label, e.g. "Read". */
  label: string
  /** 1-based slot number (S01/29). */
  slot: number
  /** Thread colour used by Loom / Brawl / charts. */
  color: string
  icon: IconName
  /** Relative frequency in the demo simulator. */
  weight: number
}

const raw: [string, string, string, IconName, number][] = [
  ['GIT', 'Git', '#5b8def', 'git', 4.5],
  ['READ', 'Read', '#e0a92b', 'file', 15],
  ['GREP', 'Grep', '#b85fd0', 'search', 13.5],
  ['LS', 'LS', '#d9a04a', 'folder', 3],
  ['PYTHON', 'Python', '#34a37a', 'python', 3],
  ['WRITE', 'Write', '#e46b5c', 'write', 1.6],
  ['EDIT', 'Edit', '#6b74e4', 'edit', 4],
  ['LINT', 'Lint', '#9aa53b', 'lint', 0.9],
  ['TEST', 'Test', '#3aa6b9', 'test', 1.1],
  ['RUN', 'Run', '#4db26a', 'run', 1.2],
  ['BASH', 'Bash', '#c94f9a', 'terminal', 3.5],
  ['GLOB', 'Glob', '#d98a3a', 'glob', 2.2],
  ['GRAPHQL', 'GraphQL', '#d14fa0', 'database', 0.4],
  ['AGENT', 'Agent', '#8e6bd6', 'agent', 0.6],
  ['TODOWRITE', 'TodoWrite', '#5f9e57', 'todo', 0.8],
  ['WEBSEARCH', 'WebSearch', '#3f8fcf', 'globe', 0.5],
  ['WEBFETCH', 'WebFetch', '#2f9e9e', 'download', 0.5],
  ['DOCKER', 'Docker', '#2c7be5', 'docker', 0.3],
  ['MCP_SUPABASE', 'MCP_Supabase', '#3ecf8e', 'plug', 0.3],
  ['NPM', 'Npm', '#cb3837', 'package', 0.6],
  ['CARGO', 'Cargo', '#b7663e', 'box', 0.8],
  ['BUN', 'Bun', '#c8a46e', 'zap', 0.7],
  ['CURL', 'Curl', '#4a90a4', 'link', 0.3],
  ['NOTEBOOK', 'Notebook', '#e98b2e', 'notebook', 0.15],
  ['TASK', 'Task', '#7a6fd0', 'task', 0.4],
  ['PLAN', 'Plan', '#9b7b4f', 'plan', 0.2],
  ['MCP_GITHUB', 'MCP_GitHub', '#555b66', 'github', 0.3],
  ['FORMAT', 'Format', '#7e9c3d', 'format', 0.3],
  ['DIFF', 'Diff', '#c0605a', 'diff', 0.3],
]

export const TOOLS: ToolDef[] = raw.map(([id, label, color, icon, weight], i) => ({
  id,
  label,
  slot: i + 1,
  color,
  icon,
  weight,
}))

export const TOOL_COUNT = TOOLS.length

const byId = new Map(TOOLS.map((t) => [t.id, t]))
export function tool(id: string): ToolDef {
  return byId.get(id) ?? byId.get('BASH')!
}

export const slotLabel = (t: ToolDef) => `S${String(t.slot).padStart(2, '0')}/${TOOL_COUNT}`

/** NotebookEdit shares the NOTEBOOK slot with NotebookRead, so the original name decides. */
export function countsAsEdit(toolId: string, name = ''): boolean {
  return toolId === 'EDIT' || toolId === 'WRITE' || name === 'NotebookEdit'
}

/** How a file touch should be tallied on the Files page. */
export function fileTouchKind(toolId: string, name = ''): 'read' | 'edit' | 'write' | 'other' {
  if (name === 'NotebookRead' || toolId === 'READ') return 'read'
  if (toolId === 'WRITE') return 'write'
  if (toolId === 'EDIT' || toolId === 'FORMAT' || name === 'NotebookEdit' || toolId === 'NOTEBOOK') return 'edit'
  return 'other'
}

const INSTALL = /^(install|i|add|remove|rm|uninstall|update|ci|link|unlink)$/

/** Bash/PowerShell text after a leading `cd … &&`, plus the executable and its positional args. */
function bashCommand(arg: string) {
  const cmd = arg.trim().replace(/^(cd [^&;]+(&&|;)\s*)+/, '')
  const words = cmd.split(/\s+/).filter(Boolean)
  const first = (words[0] ?? '').replace(/^.*[\\/]/, '').replace(/\.(?:exe|cmd|bat)$/i, '')
  const pos: string[] = []
  for (let i = 1; i < words.length; i++) {
    const w = words[i]
    if (w === '--') break
    if (w.startsWith('-') || w.startsWith('+')) continue
    pos.push(w)
  }
  return { cmd, first, pos }
}

/** Map a real Claude Code tool call to a slot id (Bash is split by command). */
export function classifyTool(name: string, arg = ''): string {
  switch (name) {
    case 'Read':
      return 'READ'
    case 'Grep':
      return 'GREP'
    case 'Glob':
      return 'GLOB'
    case 'LS':
      return 'LS'
    case 'Edit':
    case 'MultiEdit':
      return 'EDIT'
    case 'Write':
      return 'WRITE'
    case 'NotebookEdit':
    case 'NotebookRead':
      return 'NOTEBOOK'
    case 'TodoWrite':
      return 'TODOWRITE'
    case 'WebSearch':
      return 'WEBSEARCH'
    case 'WebFetch':
      return 'WEBFETCH'
    case 'Task':
    case 'Agent':
    case 'SendMessage':
      return 'AGENT'
    case 'Skill':
    case 'ToolSearch':
      return 'TASK'
    case 'ExitPlanMode':
    case 'EnterPlanMode':
      return 'PLAN'
  }
  if (name.startsWith('mcp__')) {
    if (/github/i.test(name)) return 'MCP_GITHUB'
    if (/graphql/i.test(name)) return 'GRAPHQL'
    return 'MCP_SUPABASE'
  }
  if (name === 'Bash' || name === 'PowerShell') {
    const { cmd, first, pos } = bashCommand(arg)
    if (first === 'git' || first === 'gh') return 'GIT'
    if (first === 'ls' || first === 'dir' || first === 'tree') return 'LS'
    if (first === 'pytest' || first === 'vitest' || first === 'jest') return 'TEST'
    if (/^python3?$|^uv$/.test(first)) {
      // `python -m pytest` / `uv run pytest` are test runs; `pip install pytest` is not.
      const mod = pos[0] === 'run' ? pos[1] : pos[0]
      if (mod === 'pytest' || mod === 'unittest') return 'TEST'
      return 'PYTHON'
    }
    if (/^pip3?$/.test(first)) return 'PYTHON'
    if (first === 'docker' || first === 'docker-compose') return 'DOCKER'
    if (first === 'npm' || first === 'npx' || first === 'pnpm' || first === 'yarn' || first === 'bunx') {
      // Match the subcommand, not a package name (`npm install vitest` is not a test run).
      if (!INSTALL.test(pos[0] ?? '')) {
        if (/\b(test|vitest|jest)\b/.test(cmd)) return 'TEST'
        if (/\b(lint|eslint|tsc)\b/.test(cmd)) return 'LINT'
        if (/\b(prettier|rustfmt|gofmt|black)\b/.test(cmd)) return 'FORMAT'
        if (/\b(run|dev|start)\b/.test(cmd)) return 'RUN'
      }
      return first === 'bunx' ? 'BUN' : 'NPM'
    }
    if (first === 'cargo') {
      if (pos[0] === 'test') return 'TEST'
      if (pos[0] === 'clippy') return 'LINT'
      if (pos[0] === 'fmt') return 'FORMAT'
      return 'CARGO'
    }
    if (first === 'bun') {
      if (!INSTALL.test(pos[0] ?? '')) {
        if (/\btest\b/.test(cmd)) return 'TEST'
        if (/\b(lint|eslint|tsc)\b/.test(cmd)) return 'LINT'
        if (/\b(prettier|rustfmt|gofmt|black)\b/.test(cmd)) return 'FORMAT'
      }
      return 'BUN'
    }
    if (first === 'curl' || first === 'wget') return 'CURL'
    if (/^(rg|grep|ag)$/.test(first)) return 'GREP'
    if (/^(cat|head|tail|sed)$/.test(first)) return 'READ'
    if (/^(prettier|rustfmt|gofmt|black)$/.test(first)) return 'FORMAT'
    if (first === 'diff') return 'DIFF'
    if (first === 'ruff') return pos[0] === 'format' ? 'FORMAT' : 'LINT'
    if (/^(eslint|tsc|clippy)$/.test(first)) return 'LINT'
    if (first === 'go' && pos[0] === 'test') return 'TEST'
    if (first === 'go' && pos[0] === 'fmt') return 'FORMAT'
    if (name === 'PowerShell') {
      const ps = first.toLowerCase()
      if (ps === 'get-childitem' || ps === 'gci') return 'LS'
      if (ps === 'get-content' || ps === 'gc') return 'READ'
      if (ps === 'select-string' || ps === 'sls') return 'GREP'
    }
    return 'BASH'
  }
  return 'TASK'
}
