/**
 * Registers the Codebase (code.byted.org) change request provider for the official Forge change request panel.
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-experimental-forge'
import z from '@deepseek-ai/schemastery'
import { createBytedcli, type Bytedcli } from './bytedcli.ts'
import { createCodebaseProvider } from './provider.ts'

export const name = 'codebase-mr-review'
export const inject = ['forge']

/** Tunables the profile can override in this row's `config`. */
export const Config = z.object({
  cliCommand: z.string().default('bytedcli'),
  timeoutMs: z.number().default(25_000),
  maxOutputBytes: z.number().default(16 * 1024 * 1024),
  maxViewerItems: z.number().default(100),
  viewerCacheMs: z.number().default(300_000),
  maxFetchConcurrency: z.number().default(4),
})

type Config = ReturnType<typeof Config>

function positiveInteger(value: number, key: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`codebase-mr-review: ${key} must be a positive safe integer`)
}

export function apply(ctx: Context, config: Config): void {
  if (config.cliCommand.trim() === '') throw new Error('codebase-mr-review: cliCommand must not be empty')
  positiveInteger(config.timeoutMs, 'timeoutMs')
  positiveInteger(config.maxOutputBytes, 'maxOutputBytes')
  positiveInteger(config.maxViewerItems, 'maxViewerItems')
  positiveInteger(config.viewerCacheMs, 'viewerCacheMs')
  positiveInteger(config.maxFetchConcurrency, 'maxFetchConcurrency')
  if (config.maxViewerItems > 100) throw new Error('codebase-mr-review: maxViewerItems must be no greater than 100')

  const lifetime = new AbortController()
  ctx.effect(() => () => { lifetime.abort() }, 'codebase-mr-review: lifetime')

  const raw = createBytedcli({
    command: config.cliCommand,
    timeoutMs: config.timeoutMs,
    maxOutputBytes: config.maxOutputBytes,
  })
  // A registered provider may still have calls in flight when the plugin unloads. The combined signal makes the
  // subprocess adapter terminate them at the plugin's lifetime, not only at a caller's or fetch deadline.
  const cli: Bytedcli = {
    json: (args, signal) => raw.json(args, AbortSignal.any([signal, lifetime.signal])),
    raw: (args, signal) => raw.raw(args, AbortSignal.any([signal, lifetime.signal])),
  }
  const provider = createCodebaseProvider({
    cli,
    maxViewerItems: config.maxViewerItems,
    viewerCacheMs: config.viewerCacheMs,
    maxFetchConcurrency: config.maxFetchConcurrency,
  })
  ctx.forge.register(provider)
}
