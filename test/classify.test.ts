import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyTool, countsAsEdit, fileTouchKind } from '../src/engine/tools.ts'

const bash = (arg: string) => classifyTool('Bash', arg)

test('maps claude tool names onto slots', () => {
  assert.equal(classifyTool('Read'), 'READ')
  assert.equal(classifyTool('MultiEdit'), 'EDIT')
  assert.equal(classifyTool('NotebookRead'), 'NOTEBOOK')
  assert.equal(classifyTool('EnterPlanMode'), 'PLAN')
  assert.equal(classifyTool('SendMessage'), 'AGENT')
  assert.equal(classifyTool('SomethingElse'), 'TASK')
  assert.equal(classifyTool('mcp__github__create_issue'), 'MCP_GITHUB')
  assert.equal(classifyTool('mcp__supabase__query'), 'MCP_SUPABASE')
})

test('keeps real commands on the slot the shell already used', () => {
  assert.equal(bash('git status'), 'GIT')
  assert.equal(bash('cd repo && git status'), 'GIT')
  assert.equal(bash('npm test'), 'TEST')
  assert.equal(bash('npm run lint'), 'LINT')
  assert.equal(bash('npm run dev'), 'RUN')
  assert.equal(bash('npm run build'), 'RUN')
  assert.equal(bash('npm install'), 'NPM')
  assert.equal(bash('cargo test --lib'), 'TEST')
  assert.equal(bash('cargo clippy'), 'LINT')
  assert.equal(bash('cargo build'), 'CARGO')
  assert.equal(bash('bun test'), 'TEST')
  assert.equal(bash('bun run dev'), 'BUN')
  assert.equal(bash('python3 script.py'), 'PYTHON')
  assert.equal(bash('pytest -q'), 'TEST')
  assert.equal(bash('curl https://example.com'), 'CURL')
  assert.equal(bash('docker compose up'), 'DOCKER')
  assert.equal(bash('eslint src'), 'LINT')
})

test('does not treat package installs as test or lint runs', () => {
  assert.equal(bash('npm install vitest'), 'NPM')
  assert.equal(bash('npm i eslint'), 'NPM')
  assert.equal(bash('yarn add jest'), 'NPM')
  assert.equal(bash('pnpm add typescript'), 'NPM')
  assert.equal(bash('cargo add clippy'), 'CARGO')
  assert.equal(bash('bun add some-test-helper'), 'BUN')
  assert.equal(bash('cd app && npm install vitest'), 'NPM')
})

test('recognizes test runners and go test by subcommand', () => {
  assert.equal(bash('jest'), 'TEST')
  assert.equal(bash('jest --watch'), 'TEST')
  assert.equal(bash('go test ./...'), 'TEST')
  assert.equal(bash('go get github.com/foo/latest'), 'BASH')
  assert.equal(bash('python -m pytest'), 'TEST')
  assert.equal(bash('python3 -m unittest discover'), 'TEST')
  assert.equal(bash('uv run pytest'), 'TEST')
  assert.equal(bash('pip install pytest'), 'PYTHON')
})

test('strips windows executable suffixes and paths', () => {
  assert.equal(bash('C:\\Python\\python.exe -m pytest'), 'TEST')
  assert.equal(bash('git.exe status'), 'GIT')
  assert.equal(bash('npm.cmd test'), 'TEST')
  assert.equal(classifyTool('PowerShell', 'pytest.exe -q'), 'TEST')
})

test('counts notebook edits without treating notebook reads as edits', () => {
  assert.equal(countsAsEdit('EDIT'), true)
  assert.equal(countsAsEdit('WRITE'), true)
  assert.equal(countsAsEdit('NOTEBOOK', 'NotebookEdit'), true)
  assert.equal(countsAsEdit('NOTEBOOK', 'NotebookRead'), false)
  assert.equal(countsAsEdit('READ'), false)
  assert.equal(fileTouchKind('NOTEBOOK', 'NotebookRead'), 'read')
  assert.equal(fileTouchKind('NOTEBOOK', 'NotebookEdit'), 'edit')
  assert.equal(fileTouchKind('NOTEBOOK'), 'edit')
  assert.equal(fileTouchKind('READ'), 'read')
  assert.equal(fileTouchKind('FORMAT'), 'edit')
})

test('maps formatter and bun lint commands onto Format and Lint', () => {
  assert.equal(bash('npx prettier --write src'), 'FORMAT')
  assert.equal(bash('yarn prettier'), 'FORMAT')
  assert.equal(bash('pnpm exec prettier --check .'), 'FORMAT')
  assert.equal(bash('cargo fmt'), 'FORMAT')
  assert.equal(bash('bun run lint'), 'LINT')
  assert.equal(bash('bunx vitest'), 'TEST')
  assert.equal(bash('npm install prettier'), 'NPM')
  assert.equal(bash('bun add eslint'), 'BUN')
})

test('maps go fmt, ruff format, and PowerShell inspection commands', () => {
  assert.equal(bash('go fmt ./...'), 'FORMAT')
  assert.equal(bash('gofmt -w .'), 'FORMAT')
  assert.equal(bash('ruff format .'), 'FORMAT')
  assert.equal(bash('ruff check .'), 'LINT')
  assert.equal(classifyTool('PowerShell', 'Get-ChildItem'), 'LS')
  assert.equal(classifyTool('PowerShell', 'gci src'), 'LS')
  assert.equal(classifyTool('PowerShell', 'Get-Content README.md'), 'READ')
  assert.equal(classifyTool('PowerShell', 'Select-String TODO src'), 'GREP')
  assert.equal(bash('Get-ChildItem'), 'BASH')
})
