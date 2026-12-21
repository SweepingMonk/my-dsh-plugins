import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { WebError } from '@deepseek-ai/dsh-web';
import z from '@deepseek-ai/schemastery';
import { AnySearchClient, invalidResponse, isObject } from './client.js';
export const name = 'web-provider-anysearch';
export const inject = ['web', 'credentials'];
export const Config = z.object({
    apiKeyEnv: z.string().role('credential-ref').default('ANYSEARCH_API_KEY'),
    baseURL: z.string().default('https://api.anysearch.com'),
    searchTimeoutMs: z.number().step(1).min(1).max(120000).default(25000),
    fetchTimeoutMs: z.number().step(1).min(1).max(120000).default(35000),
    searchNumResults: z.number().step(1).min(1).max(10).default(8),
    searchMaxSnippetChars: z.number().step(1).min(1).max(50000).default(600),
    fetchMaxCharacters: z.number().step(1).min(1).max(50000).default(50000),
});
function webURL(input) {
    if (typeof input !== 'string')
        return undefined;
    const url = URL.parse(input);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password)
        return undefined;
    return input.trim();
}
function text(value) {
    return typeof value === 'string' ? value.trim() : '';
}
// Count code points like Extract, without allocating an array for the whole page.
function prefix(input, limit) {
    if (input.length <= limit)
        return input;
    let end = 0;
    for (const char of input) {
        end += char.length;
        if (--limit === 0)
            break;
    }
    return input.slice(0, end);
}
function sourceOf(item, limit) {
    if (!isObject(item))
        throw invalidResponse();
    const url = webURL(item.url);
    if (!url)
        return undefined; // Vertical results without a URL cannot be cited.
    const title = text(item.title);
    const excerpt = text(item.snippet) || text(item.content);
    const date = text(item.published_at);
    const iso = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/;
    return {
        url,
        ...(title && { title }),
        ...(excerpt && { snippet: prefix(excerpt, limit) }),
        ...(iso.test(date) && Number.isFinite(Date.parse(date)) && { publishedAt: date }),
    };
}
function searchProvider(client, config) {
    return {
        id: 'anysearch-search', title: 'AnySearch',
        description: { en: 'Web search via AnySearch. Limited anonymous quota without a key.', zh: '通过 AnySearch 搜索网页，无密钥时使用匿名额度。' },
        available: () => client.available(),
        async search({ query, maxResults }, signal) {
            if (!text(query) || (maxResults !== undefined && (!Number.isSafeInteger(maxResults) || maxResults < 1))) {
                throw new WebError('AnySearch requires a query and a positive result limit', 'WEB_PROVIDER_ERROR');
            }
            const count = Math.min(maxResults ?? 10, config.searchNumResults);
            const data = await client.post('search', { query: query.trim(), max_results: count }, config.searchTimeoutMs, signal);
            if (!Array.isArray(data.results))
                throw invalidResponse();
            const sources = [];
            for (const item of data.results) {
                const source = sourceOf(item, config.searchMaxSnippetChars);
                if (!source)
                    continue;
                if (sources.length === count)
                    return { sources, truncated: true };
                sources.push(source);
            }
            return { sources, truncated: false };
        },
    };
}
function fetchProvider(client, config) {
    return {
        id: 'anysearch-fetch', title: 'AnySearch',
        description: { en: 'Send a public URL to AnySearch for text extraction.', zh: '将公开网址发送给 AnySearch 提取正文。' },
        available: () => client.available(),
        async fetch(request, signal) {
            const url = webURL(request.url);
            if (!url || Buffer.byteLength(JSON.stringify({ url })) > 16384) {
                throw new WebError('AnySearch requires a valid HTTP(S) URL within the 16 KiB request limit', 'WEB_INVALID_URL');
            }
            const data = await client.post('extract', { url }, config.fetchTimeoutMs, signal);
            if (webURL(data.url) !== url || typeof data.content !== 'string' || !data.content.trim())
                throw invalidResponse();
            const content = prefix(data.content, config.fetchMaxCharacters);
            // Extract only reports the submitted URL and text, not the origin's HTTP status.
            return {
                url, statusCode: 200,
                body: { kind: 'text', content },
                truncated: content.length < data.content.length || data.content.endsWith('...(content truncated)'),
            };
        },
    };
}
export function apply(ctx, config) {
    const ref = credentialRef(config.apiKeyEnv);
    const client = new AnySearchClient(config.baseURL, async () => (await ctx.credentials.resolve(ref))?.value);
    ctx.effect(() => () => client.dispose(), 'anysearch.requests');
    ctx.on('credentials/reference-updated', changed => {
        if (changed === ref)
            client.credentialChanged();
    });
    // Both registrations are owned and removed by this plugin's Cordis fiber.
    ctx.web.registerSearchProvider(searchProvider(client, config));
    ctx.web.registerFetchProvider(fetchProvider(client, config));
}
