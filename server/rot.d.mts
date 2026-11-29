import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
export function rotFinderPlugin(): Plugin
export function handleRot(req: IncomingMessage, res: ServerResponse): Promise<void>
export function sessionCwd(id: string): string | undefined
export function scanRot(dir: string): Promise<unknown>
