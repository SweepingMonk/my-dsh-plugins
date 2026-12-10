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

import { effortsFromCatalogModel } from './efforts.js'

/** The console's block markers. */
const START_MARKER = /^#\s*opencode-console:start(?:\s|$)/
const END_MARKER = /^#\s*opencode-console:end(?:\s|$)/

/** The loader entry id the console's routes live on. */
const ROUTE_ENTRY_ID = 'llm-pi-ai'

/**
 * Locate the console block in a patch document's lines.
 * @param lines Document lines.
 * @returns Marker line indices, or `null` when the document has no block.
 */
export function findConsoleBlock(lines) {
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
export function parseRows(lines, block) {
  const rows = []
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
function emptySummary() {
  return { total: 0, patched: 0, kept: 0, nonReasoning: 0, unknown: 0, unknownModels: [] }
}

/**
 * Apply one model's reasoning metadata.
 * @param model Configured model entry, mutated in place.
 * @param efforts Levels to write.
 * @param meta Catalog entry the levels came from, when they did.
 * @returns Whether anything changed.
 */
function writeEfforts(model, efforts, meta) {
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
export function repairDocument(request) {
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
    && candidate.value.id === ROUTE_ENTRY_ID).at(-1)
  if (row === undefined) return { changed: false, text, reason: 'no-route-row', summary: emptySummary() }
  const providers = row.value.config?.providers
  if (providers === null || typeof providers !== 'object' || Array.isArray(providers)) {
    return { changed: false, text, reason: 'no-providers', summary: emptySummary() }
  }

  const summary = emptySummary()
  for (const [route, profile] of Object.entries(providers)) {
    if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) continue
    // A route-wide budget is the only way a budget-based model turns a level
    // into a different request; it stays opt-in because the numbers are a
    // deployment choice, not something the catalog states.
    if (thinkingBudgets !== undefined && profile.thinkingBudgets === undefined) {
      profile.thinkingBudgets = { ...thinkingBudgets }
    }
    const models = Array.isArray(profile.models) ? profile.models : []
    for (const model of models) {
      if (model === null || typeof model !== 'object' || typeof model.id !== 'string') continue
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
