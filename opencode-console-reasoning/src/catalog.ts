/**
 * Read the pi-ai provider catalog that ships with the running DeepSeek
 * Harness, so the reasoning metadata written into configuration is exactly the
 * metadata the adapter downstream actually honours.
 *
 * The catalog lives beside the Harness installation, not beside this plugin:
 * bundled packages resolve from the installation and the profile's
 * `node_modules` holds only profile-installed bundles. The reader therefore
 * takes an ordered list of roots and accepts either a packed `app.asar` (the
 * desktop application) or a plain directory that already contains
 * `node_modules` (a source checkout).
 *
 * @module @local/opencode-console-reasoning/catalog
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { isFile, readAsarText } from './asar.ts'

/** Package-relative path of the model data inside the installation. */
const PACKAGE_DATA_PATH = 'node_modules/@earendil-works/pi-ai/dist/providers/data'

export interface CatalogModel {
  reasoning?: unknown
  thinkingLevelMap?: Record<string, unknown> | null
  compat?: Record<string, unknown> | null
  api?: unknown
}

export type CatalogModels = Map<string, CatalogModel>
export type CatalogLookup = (route: string, id: string) => CatalogModel | undefined

export interface CatalogRoot {
  kind: 'asar' | 'dir'
  path: string
}

export interface CatalogReaderOptions {
  asarPath?: string
  home?: string
  roots?: CatalogRoot[]
  log?: (message: string) => void
  readText?: (root: CatalogRoot, relativePath: string) => string
}

export interface CatalogReader {
  roots: CatalogRoot[]
  read(provider: string): CatalogModels | undefined
  lookup(): CatalogLookup
  available(): boolean
}

/**
 * Candidate locations of the shipped catalog, most specific first.
 * @param options Explicit overrides from plugin configuration or the environment.
 * @returns Roots to try, each tagged with how its files are read.
 */
export function catalogRoots(options: CatalogReaderOptions = {}): CatalogRoot[] {
  const roots: CatalogRoot[] = []
  const pushAsar = (path: string | undefined): void => {
    if (typeof path === 'string' && path.length > 0) roots.push({ kind: 'asar', path: resolve(path) })
  }
  const pushDir = (path: string | undefined): void => {
    if (typeof path === 'string' && path.length > 0) roots.push({ kind: 'dir', path: resolve(path) })
  }
  pushAsar(options.asarPath)
  pushAsar(process.env.DSH_ASAR)
  // Electron exposes Resources/ here; a plain Node boot of the same profile does not.
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  pushAsar(resourcesPath === undefined ? undefined : join(resourcesPath, 'app.asar'))
  // macOS .app layout: Contents/MacOS/<binary> → Contents/Resources/app.asar.
  if (typeof process.execPath === 'string' && process.execPath.length > 0) {
    const contents = dirname(dirname(process.execPath))
    pushAsar(join(contents, 'Resources', 'app.asar'))
    // npm/pnpm-installed CLI next to its own node_modules.
    pushDir(join(dirname(process.execPath), '..'))
  }
  pushAsar('/Applications/DeepSeek Harness.app/Contents/Resources/app.asar')
  // Source checkout: walk up from the working directory and the Harness home.
  const starts = [process.cwd(), options.home, process.env.DSH_HOME]
    .filter((path): path is string => typeof path === 'string' && path.length > 0)
  for (const start of starts) {
    let current = resolve(start)
    for (let depth = 0; depth < 8; depth++) {
      pushDir(current)
      const parent = dirname(current)
      if (parent === current) break
      current = parent
    }
  }
  return roots
}

/**
 * Strip the `<provider>/` prefix the console puts on model ids.
 *
 * `opencode-console` writes `opencode-go/glm-5.3` because the console gateway
 * expects that spelling on the wire, while the installed catalog lists the same
 * model as `glm-5.3`. The wire id must not change, so the prefix is only
 * stripped for the catalog lookup.
 * @param route Provider route key, for example `opencode-go`.
 * @param id Configured model id.
 * @returns The id spelled the way the catalog might spell it.
 */
export function catalogIdCandidates(route: string, id: string): string[] {
  const candidates = [id]
  const prefix = `${route}/`
  if (id.startsWith(prefix)) candidates.push(id.slice(prefix.length))
  const slash = id.lastIndexOf('/')
  if (slash >= 0 && slash < id.length - 1) candidates.push(id.slice(slash + 1))
  return [...new Set(candidates)]
}

/**
 * Index one provider data document by model id.
 *
 * The document is keyed by wire protocol and then by a namespaced model key
 * (`chat:<id>`); several protocols may describe the same id with the same
 * capability facts, so the first entry wins.
 * @param document Parsed provider data JSON.
 * @returns Models by id.
 */
export function parseProviderData(document: unknown): CatalogModels {
  const models: CatalogModels = new Map()
  if (document === null || typeof document !== 'object') return models
  for (const entries of Object.values(document as Record<string, unknown>)) {
    if (entries === null || typeof entries !== 'object') continue
    for (const value of Object.values(entries)) {
      if (value === null || typeof value !== 'object') continue
      const entry = value as Record<string, unknown>
      const id = typeof entry.id === 'string' ? entry.id : undefined
      if (id === undefined || models.has(id)) continue
      models.set(id, {
        reasoning: entry.reasoning,
        thinkingLevelMap: entry.thinkingLevelMap as CatalogModel['thinkingLevelMap'],
        compat: entry.compat as CatalogModel['compat'],
        api: entry.api,
      })
    }
  }
  return models
}

/**
 * Create a cached catalog reader.
 *
 * `readText` is injected so tests can exercise the lookup without a real
 * installation; the default reads a packed archive through {@link readAsarText}
 * and a plain directory through `fs`.
 * @param options Roots to search, an override reader, and a diagnostic sink.
 * @returns A reader that resolves one provider's models, or `undefined`.
 */
export function createCatalogReader(options: CatalogReaderOptions = {}): CatalogReader {
  const roots = options.roots ?? catalogRoots(options)
  const log = options.log ?? (() => {})
  const readText = options.readText ?? ((root, relativePath) => {
    if (root.kind === 'asar') {
      const path = join(root.path, 'dsh', relativePath)
      try {
        return readFileSync(path, 'utf8')
      } catch {
        return readAsarText(root.path, `dsh/${relativePath}`)
      }
    }
    return readFileSync(join(root.path, relativePath), 'utf8')
  })
  const cache = new Map<string, CatalogModels | undefined>()
  let reportedMissing = false

  const providerFile = (provider: string): string => `${PACKAGE_DATA_PATH}/${provider}.json`

  return {
    /** Roots this reader searches, for diagnostics. */
    roots,
    /**
     * Read one provider's models.
     * @param provider Catalog provider id, which is also the route key.
     * @returns Models by id, or `undefined` when the installed catalog does not describe it.
     */
    read(provider) {
      if (cache.has(provider)) return cache.get(provider)
      const relativePath = providerFile(provider)
      let models
      for (const root of roots) {
        try {
          models = parseProviderData(JSON.parse(readText(root, relativePath)))
          break
        } catch {
          // A candidate root simply does not hold the catalog; keep looking.
        }
      }
      if (models === undefined) {
        if (!reportedMissing) {
          reportedMissing = true
          log(`opencode-console-reasoning: no pi-ai catalog at ${roots.map(root => root.path).join(', ')}`)
        }
        cache.set(provider, undefined)
        return undefined
      }
      cache.set(provider, models)
      return models
    },
    /**
     * Build the lookup the patch repair uses.
     * @returns `(route, id) => catalog entry | undefined`.
     */
    lookup() {
      return (route, id) => {
        const models = this.read(route)
        if (models === undefined) return undefined
        for (const candidate of catalogIdCandidates(route, id)) {
          const model = models.get(candidate)
          if (model !== undefined) return model
        }
        return undefined
      }
    },
    /**
     * Whether at least one candidate root holds a shipped catalog.
     * @returns Whether any provider could be read.
     */
    available() {
      return roots.some(root => root.kind === 'dir'
        ? isFile(join(root.path, 'node_modules/@earendil-works/pi-ai/package.json'))
        : isFile(root.path))
    },
  }
}
