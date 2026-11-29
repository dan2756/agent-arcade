import {
  Bot, Box, Braces, CheckCheck, CircleCheck, Code, Container, Database, Diff, Download, FilePen, FileText,
  Folder, GitBranch, Globe, Link, ListChecks, ListTodo, NotebookPen, Package, PencilLine, Play,
  Plug, Search, SquareTerminal, Wand2, Zap, FlaskConical, GitPullRequest, type LucideProps,
} from 'lucide-react'
import type { ComponentType } from 'react'
import { tool, type IconName } from '../engine/tools'

const MAP: Record<IconName, ComponentType<LucideProps>> = {
  git: Code,
  file: FileText,
  search: Search,
  folder: Folder,
  python: SquareTerminal,
  write: FilePen,
  edit: PencilLine,
  lint: CheckCheck,
  test: FlaskConical,
  run: Play,
  terminal: SquareTerminal,
  glob: Braces,
  database: Database,
  agent: Bot,
  todo: ListTodo,
  globe: Globe,
  download: Download,
  docker: Container,
  plug: Plug,
  package: Package,
  box: Box,
  zap: Zap,
  link: Link,
  notebook: NotebookPen,
  task: ListChecks,
  plan: CircleCheck,
  github: GitPullRequest,
  format: Wand2,
  diff: Diff,
}

/** Icon for a tool slot id ("READ") — lucide line icons, like the reference app. */
export function ToolIcon({ toolId, size = 14, ...rest }: { toolId: string; size?: number } & LucideProps) {
  const Icon = MAP[tool(toolId).icon] ?? GitBranch
  return <Icon size={size} strokeWidth={1.75} {...rest} />
}
