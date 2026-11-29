import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
export function liveTranscriptPlugin(): Plugin
export function handleLive(req: IncomingMessage, res: ServerResponse): void
export function claudeProjectsDir(): string
export function summarizeInput(name: string, input?: Record<string, unknown>): { arg: string; file?: string }
export function parseLine(line: string, fileInfo: { path: string; project: string; sessionId: string; title: string }): unknown[]
