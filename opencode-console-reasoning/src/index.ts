/**
 * Restore reasoning-effort levels for the model routes `opencode-console`
 * writes into the DeepSeek Harness home patch.
 *
 * `npx @opencode/console setup deepseek-harness` owns a marked block in
 * `$DSH_HOME/cordis.patch.yml` that configures `llm-pi-ai` with the console's
 * providers. Its model entries carry only id, name, context window, output cap,
 * and input modalities, so two independent mechanisms that would otherwise
 * offer a reasoning-depth picker both stay silent:
 *
 * 1. the entry declares no `reasoningEfforts`, and
 * 2. `opencode-go` entries are named `opencode-go/<model>`, which never matches
 *    the installed pi-ai catalog entry of the same model, so `llm-pi-ai` cannot
 *    inherit `reasoning`, `thinkingLevelMap`, or `compat` either. The prefixed
 *    id is what the console gateway expects on the wire and must stay.
 *
 * The Models settings page cannot repair this: it persists into the profile
 * patch, and the home patch is a later layer, so its save is refused with
 * "overridden by a home patch". The block itself is therefore the only place a
 * durable fix can live — and the console rewrites it on every `setup`/`sync`,
 * which is why this plugin re-checks the document instead of patching once.
 *
 * Every value written comes from the pi-ai catalog shipped with the running
 * Harness, so the configuration states exactly the capability the adapter
 * downstream honours. Models the catalog does not describe get the configured
 * fallback ladder (`off`/`low`/`medium`/`high` by default).
 *
 * @module @local/opencode-console-reasoning
 */

import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { createCatalogReader } from './catalog.ts'
import { fallbackEfforts, type ReasoningEfforts } from './efforts.ts'
import { repairDocument } from './patch.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'opencode-console-reasoning'

/** The home patch path is resolved from the launching profile. */
export const inject = ['profileContext']

/** Poll interval bounds, in milliseconds. */
const MIN_INTERVAL_MS = 250
const DEFAULT_INTERVAL_MS = 2000

export interface HostContext {
  profileContext?: {
    home?: string
  }
  logger: {
    info(message: string): void
    warn(message: string): void
    debug(message: string): void
  }
  effect(effect: () => () => void): unknown
}

interface PluginOptions {
  patchPath?: string
  asarPath?: string
  mode: 'fill' | 'refresh'
  intervalMs: number
  fallbackEfforts: ReasoningEfforts | undefined
  thinkingBudgets?: object
  dryRun: boolean
}

/**
 * Normalize the loader row's config.
 * @param config Raw row config.
 * @returns Options with invalid values replaced by defaults.
 */
function normalize(config: unknown): PluginOptions {
  const raw = config !== null && typeof config === 'object' ? config as Record<string, unknown> : {}
  const interval = Number(raw.intervalMs)
  const budgets = raw.thinkingBudgets !== null && typeof raw.thinkingBudgets === 'object'
    ? raw.thinkingBudgets as object
    : undefined
  return {
    patchPath: typeof raw.patchPath === 'string' && raw.patchPath.length > 0 ? raw.patchPath : undefined,
    asarPath: typeof raw.asarPath === 'string' && raw.asarPath.length > 0 ? raw.asarPath : undefined,
    mode: raw.mode === 'refresh' ? 'refresh' : 'fill',
    intervalMs: Number.isFinite(interval) ? Math.max(MIN_INTERVAL_MS, Math.trunc(interval)) : DEFAULT_INTERVAL_MS,
    fallbackEfforts: fallbackEfforts(raw.fallbackEfforts),
    thinkingBudgets: budgets,
    dryRun: raw.dryRun === true,
  }
}

/**
 * Write a document without ever exposing a half-written patch file.
 * @param path Destination path.
 * @param content Complete document text.
 */
function writeAtomic(path: string, content: string): void {
  const directory = dirname(path)
  const temporary = join(directory, `.${basename(path)}.${process.pid}.tmp`)
  let mode = 0o600
  try {
    mode = statSync(path).mode & 0o777
  } catch {
    // A document that does not exist yet takes the private default.
  }
  writeFileSync(temporary, content, { mode })
  chmodSync(temporary, mode)
  renameSync(temporary, path)
}

/**
 * Mount the repair loop.
 * @param ctx Cordis context carrying the profile and a logger.
 * @param config Loader row config.
 */
export function apply(ctx: HostContext, config: unknown): void {
  const options = normalize(config)
  const home = ctx.profileContext?.home
  const patchPath = options.patchPath
    ?? (typeof home === 'string' && home.length > 0 ? join(home, 'cordis.patch.yml') : undefined)
  if (patchPath === undefined) {
    ctx.logger.warn('opencode-console-reasoning: no profile home, so there is no home patch to repair')
    return
  }
  const catalog = createCatalogReader({
    asarPath: options.asarPath,
    home,
    log: message => ctx.logger.warn(message),
  })
  const lookup = catalog.lookup()
  let lastSeen: string | undefined
  let running = false
  let reportedMissingDocument = false

  const run = (): void => {
    if (running) return
    running = true
    try {
      let text
      try {
        text = readFileSync(patchPath, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw error
        if (!reportedMissingDocument) {
          reportedMissingDocument = true
          ctx.logger.debug(`opencode-console-reasoning: no home patch at ${patchPath} yet`)
        }
        return
      }
      reportedMissingDocument = false
      if (text === lastSeen) return
      lastSeen = text
      const repaired = repairDocument({
        text,
        lookup,
        fallback: options.fallbackEfforts,
        thinkingBudgets: options.thinkingBudgets,
        mode: options.mode,
      })
      if (!repaired.changed) {
        if (repaired.reason !== undefined) {
          ctx.logger.debug(`opencode-console-reasoning: nothing to repair (${repaired.reason})`)
        }
        return
      }
      if (options.dryRun) {
        ctx.logger.info(`opencode-console-reasoning: would repair ${repaired.summary.patched} model(s) in ${patchPath}`)
        return
      }
      writeAtomic(patchPath, repaired.text)
      // Record what the document now holds rather than what was read: a later
      // console sync can restore byte-identical original text, and treating
      // that as "already processed" would skip the repair for good.
      lastSeen = repaired.text
      const { patched, unknown, nonReasoning, kept, total } = repaired.summary
      ctx.logger.info(
        `opencode-console-reasoning: reasoning efforts written for ${patched}/${total} model(s) in ${patchPath}`
        + ` (${kept} already declared, ${nonReasoning} without reasoning, ${unknown} not in the installed catalog)`,
      )
      if (repaired.summary.unknownModels.length > 0) {
        ctx.logger.debug(`opencode-console-reasoning: fallback effort ladder used for ${repaired.summary.unknownModels.join(', ')}`)
      }
    } finally {
      running = false
    }
  }

  ctx.effect(() => {
    let disposed = false
    const tick = () => {
      if (disposed) return
      try {
        run()
      } catch (error) {
        ctx.logger.warn(`opencode-console-reasoning: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    tick()
    const timer = setInterval(tick, options.intervalMs)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  })
}
