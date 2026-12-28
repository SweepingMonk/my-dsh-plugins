/**
 * Rewrite the `opencode-console` route block so each model states the reasoning
 * levels it offers.
 *
 * The block is the console's own region of the home patch: a start marker line,
 * one single-line JSON loader row per entry, an end marker line, and whatever
 * the user keeps outside it. Nothing outside the block is touched, and rows
 * inside it are re-serialized only when a field actually changes, so a second
 * pass over repaired text produces identical bytes and therefore no write.
 *
 * @module @local/opencode-console-reasoning/patch
 */

import type { CatalogLookup, CatalogModel } from './catalog.ts'
import { effortsFromCatalogModel, type ReasoningEfforts } from './efforts.ts'

/** The console's block markers. */
const START_MARKER = /^#\s*opencode-console:start(?:\s|$)/
const END_MARKER = /^#\s*opencode-console:end(?:\s|$)/

/** The loader entry id the console's routes live on. */
const ROUTE_ENTRY_ID = 'llm-pi-ai'

export interface ConsoleBlock {
  start: number
  end: number
}

export interface ParsedRow {
  index: number
  value: unknown
}

export interface RepairSummary {
  total: number
  patched: number
  kept: number
  nonReasoning: number
  unknown: number
  unknownModels: string[]
}

export type RepairReason = 'no-console-block' | 'no-route-row' | 'no-providers'

export interface RepairResult {
  changed: boolean
  text: string
  reason?: RepairReason
  summary: RepairSummary
}

export interface RepairRequest {
  text: string
  lookup: CatalogLookup
  fallback: ReasoningEfforts | undefined
  thinkingBudgets?: object
  mode?: 'fill' | 'refresh'
}

interface LoaderEntry {
  config?: {
    providers?: unknown
  }
}

interface ConfiguredModel {
  id: string
  reasoningEfforts?: ReasoningEfforts
  compat?: Record<string, unknown> | null
  [key: string]: unknown
}

interface ProviderProfile {
  thinkingBudgets?: unknown
  models?: unknown
  [key: string]: unknown
}

/**
 * Locate the console block in a patch document's lines.
 * @param lines Document lines.
 * @returns Marker line indices, or `null` when the document has no block.
 */
export function findConsoleBlock(lines: string[]): ConsoleBlock | null {
  const start = lines.findIndex(line => START_MARKER.test(line))
  if (start < 0) return null
  for (let index = start + 1; index < lines.length; index++) {
    if (END_MARKER.test(lines[index])) return { start, end: index }
  }
  return null
}

/**
 * Parse the JSON loader rows inside the block.
 * @param lines Document lines.
 * @param block Marker line indices.
 * @returns The parsed rows with their line numbers; unparsable lines are skipped.
 */
export function parseRows(lines: string[], block: ConsoleBlock): ParsedRow[] {
  const rows: ParsedRow[] = []
  for (let index = block.start + 1; index < block.end; index++) {
    const trimmed = lines[index].trim()
    if (!trimmed.startsWith('- ')) continue
    try {
      rows.push({ index, value: JSON.parse(trimmed.slice(2)) })
    } catch {
      // A row this plugin cannot read is not one it wrote; leave it alone.
    }
  }
  return rows
}

/**
 * Empty repair summary.
 * @returns A summary with every counter at zero.
 */
function emptySummary(): RepairSummary {
  return { total: 0, patched: 0, kept: 0, nonReasoning: 0, unknown: 0, unknownModels: [] }
}

/**
 * Apply one model's reasoning metadata.
 * @param model Configured model entry, mutated in place.
 * @param efforts Levels to write.
 * @param meta Catalog entry the levels came from, when they did.
 * @returns Whether anything changed.
 */
function writeEfforts(model: ConfiguredModel, efforts: ReasoningEfforts, meta: CatalogModel | undefined): boolean {
  let changed = false
  if (JSON.stringify(model.reasoningEfforts) !== JSON.stringify(efforts)) {
    model.reasoningEfforts = efforts
    changed = true
  }
  // Adaptive thinking is what turns an effort level into the provider's own
  // effort field; without it pi-ai falls back to budget-based thinking, where
  // the level picks a token budget instead of a named effort.
  if (meta?.compat?.forceAdaptiveThinking === true && model.compat?.forceAdaptiveThinking !== true) {
    model.compat = { ...model.compat, forceAdaptiveThinking: true }
    changed = true
  }
  return changed
}

/**
 * Repair the console block in one patch document.
 * @param request Document text, catalog lookup, and the repair policy.
 * @returns The repaired text, whether it differs, and what happened.
 */
export function repairDocument(request: RepairRequest): RepairResult {
  const {
    text,
    lookup,
    fallback,
    thinkingBudgets,
    mode = 'fill',
  } = request
  const lines = text.split('\n')
  const block = findConsoleBlock(lines)
  if (block === null) return { changed: false, text, reason: 'no-console-block', summary: emptySummary() }
  const rows = parseRows(lines, block)
  const row = rows.filter(candidate => candidate.value !== null
    && typeof candidate.value === 'object'
    && (candidate.value as Record<string, unknown>).id === ROUTE_ENTRY_ID).at(-1)
  if (row === undefined) return { changed: false, text, reason: 'no-route-row', summary: emptySummary() }
  const providers = (row.value as LoaderEntry).config?.providers
  if (providers === null || typeof providers !== 'object' || Array.isArray(providers)) {
    return { changed: false, text, reason: 'no-providers', summary: emptySummary() }
  }

  const summary = emptySummary()
  for (const [route, profile] of Object.entries(providers)) {
    if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) continue
    const providerProfile = profile as ProviderProfile
    // A route-wide budget is the only way a budget-based model turns a level
    // into a different request; it stays opt-in because the numbers are a
    // deployment choice, not something the catalog states.
    if (thinkingBudgets !== undefined && providerProfile.thinkingBudgets === undefined) {
      providerProfile.thinkingBudgets = { ...thinkingBudgets }
    }
    const models = Array.isArray(providerProfile.models) ? providerProfile.models : []
    for (const value of models) {
      if (value === null || typeof value !== 'object' || typeof (value as ConfiguredModel).id !== 'string') continue
      const model = value as ConfiguredModel
      summary.total++
      if (mode !== 'refresh' && model.reasoningEfforts !== undefined) {
        summary.kept++
        continue
      }
      const meta = lookup(route, model.id)
      if (meta === undefined) {
        summary.unknown++
        summary.unknownModels.push(model.id)
        const efforts = fallback
        if (efforts !== undefined && writeEfforts(model, efforts, undefined)) summary.patched++
        continue
      }
      const efforts = effortsFromCatalogModel(meta)
      if (efforts === false || efforts === undefined) {
        summary.nonReasoning++
        continue
      }
      if (writeEfforts(model, efforts, meta)) summary.patched++
    }
  }

  let changed = false
  for (const { index, value } of rows) {
    const line = `- ${JSON.stringify(value)}`
    if (line !== lines[index]) {
      lines[index] = line
      changed = true
    }
  }
  return { changed, text: changed ? lines.join('\n') : text, summary }
}
