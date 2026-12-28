/**
 * Translate one pi-ai catalog model into the `reasoningEfforts` dict that
 * `@deepseek-ai/dsh-llm-pi-ai` accepts on a configured model entry.
 *
 * The dict is the whole capability statement: every key it names is an offered
 * level, its value the wire spelling dispatch sends for that level, and a level
 * left out is unsupported. The catalog expresses the same fact as
 * `reasoning` plus an optional `thinkingLevelMap`, whose own defaulting is
 * asymmetric — an absent base level means "supported, send its own name", while
 * an absent `xhigh`/`max` means unsupported. This module makes that defaulting
 * explicit so the written configuration says what it means.
 *
 * @module @local/opencode-console-reasoning/efforts
 */

import type { CatalogModel } from './catalog.ts'

/** Every pi-ai thinking level, in escalation order. */
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

export type ThinkingLevel = typeof THINKING_LEVELS[number]
export type ReasoningEfforts = Partial<Record<ThinkingLevel, string | null>>

/** Levels pi-ai treats as unsupported when the map leaves them out. */
const OPT_IN_LEVELS = new Set<ThinkingLevel>(['xhigh', 'max'])

/**
 * Derive the efforts dict for one catalog model.
 * @param model Catalog entry carrying `reasoning` and an optional `thinkingLevelMap`.
 * @returns The offered levels, or `false` for a catalog model known not to reason,
 *   or `undefined` when the entry cannot be expressed as an effort list.
 */
export function effortsFromCatalogModel(model: CatalogModel | null | undefined): ReasoningEfforts | false | undefined {
  if (model === null || typeof model !== 'object') return undefined
  if (model.reasoning === false) return false
  if (model.reasoning !== true) return undefined
  const map = model.thinkingLevelMap !== null && typeof model.thinkingLevelMap === 'object'
    ? model.thinkingLevelMap
    : {}
  const efforts: ReasoningEfforts = {}
  for (const level of THINKING_LEVELS) {
    const wire = map[level]
    if (wire === null) continue
    if (typeof wire === 'string' && wire.length > 0) {
      efforts[level] = wire
      continue
    }
    if (OPT_IN_LEVELS.has(level)) continue
    // Not thinking is the parameter's absence on every protocol this adapter
    // serves, which the schema spells as a valueless `off`.
    if (level === 'off') {
      efforts.off = null
      continue
    }
    // pi-ai maps a request for `minimal` to the same effort as `low`, so the
    // declared wire value has to follow that mapping rather than the key.
    efforts[level] = level === 'minimal' ? 'low' : level
  }
  return Object.keys(efforts).some(level => level !== 'off') ? efforts : undefined
}

/**
 * The fallback used when the installed catalog does not describe a model.
 *
 * The console's route can list a model ahead of the catalog shipped with the
 * Harness. Offering no level there would silently keep the bug being fixed, so
 * the plugin states a conservative ladder and keeps `off` available to turn
 * reasoning back off if the upstream model rejects an effort.
 * @param fallback Configured fallback: `false` disables it, omitted uses the default ladder.
 * @returns The efforts to write, or `undefined` when the fallback is disabled.
 */
export function fallbackEfforts(fallback: unknown): ReasoningEfforts | undefined {
  if (fallback === false) return undefined
  if (fallback === undefined || fallback === null) {
    return { off: null, low: 'low', medium: 'medium', high: 'high' }
  }
  const value = fallback as Record<string, unknown>
  return Object.keys(value).length === 0 ? undefined : { ...value } as ReasoningEfforts
}
