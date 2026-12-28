/**
 * Registers the Codebase (code.byted.org) change request provider for the official Forge change request panel.
 */
import z from '@deepseek-ai/schemastery';
import { createBytedcli } from './bytedcli.js';
import { createCodebaseProvider } from './provider.js';
export const name = 'dsh-forge-codebase';
export const inject = ['forge'];
/** Tunables the profile can override in this row's `config`. */
export const Config = z.object({
    cliCommand: z.string().default('bytedcli'),
    timeoutMs: z.number().default(25_000),
    maxOutputBytes: z.number().default(16 * 1024 * 1024),
    maxViewerItems: z.number().default(100),
    viewerCacheMs: z.number().default(300_000),
    maxFetchConcurrency: z.number().default(4),
});
function positiveInteger(value, key) {
    if (!Number.isSafeInteger(value) || value <= 0)
        throw new Error(`dsh-forge-codebase: ${key} must be a positive safe integer`);
}
export function apply(ctx, config) {
    if (config.cliCommand.trim() === '')
        throw new Error('dsh-forge-codebase: cliCommand must not be empty');
    positiveInteger(config.timeoutMs, 'timeoutMs');
    positiveInteger(config.maxOutputBytes, 'maxOutputBytes');
    positiveInteger(config.maxViewerItems, 'maxViewerItems');
    positiveInteger(config.viewerCacheMs, 'viewerCacheMs');
    positiveInteger(config.maxFetchConcurrency, 'maxFetchConcurrency');
    if (config.maxViewerItems > 100)
        throw new Error('dsh-forge-codebase: maxViewerItems must be no greater than 100');
    const lifetime = new AbortController();
    ctx.effect(() => () => { lifetime.abort(); }, 'dsh-forge-codebase: lifetime');
    const raw = createBytedcli({
        command: config.cliCommand,
        timeoutMs: config.timeoutMs,
        maxOutputBytes: config.maxOutputBytes,
    });
    // A registered provider may still have calls in flight when the plugin unloads. The combined signal makes the
    // subprocess adapter terminate them at the plugin's lifetime, not only at a caller's or fetch deadline.
    const cli = {
        json: (args, signal) => raw.json(args, AbortSignal.any([signal, lifetime.signal])),
        raw: (args, signal) => raw.raw(args, AbortSignal.any([signal, lifetime.signal])),
    };
    const provider = createCodebaseProvider({
        cli,
        maxViewerItems: config.maxViewerItems,
        viewerCacheMs: config.viewerCacheMs,
        maxFetchConcurrency: config.maxFetchConcurrency,
    });
    ctx.forge.register(provider);
}
