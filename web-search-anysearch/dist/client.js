import { WebError } from '@deepseek-ai/dsh-web';
export function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function invalidResponse() {
    return new WebError('AnySearch returned an invalid response', 'WEB_PROVIDER_ERROR');
}
// Bound decoded response bytes even for chunked or compressed responses.
async function readEnvelope(response) {
    if (!response.body)
        throw invalidResponse();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let text = '';
    for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > 4 * 1024 * 1024)
            throw invalidResponse();
        text += decoder.decode(chunk, { stream: true });
    }
    const value = JSON.parse(text + decoder.decode());
    if (!isObject(value))
        throw invalidResponse();
    return value;
}
const extractErrors = new Map([
    ['invalid_extract_url', 'WEB_INVALID_URL'],
    ['extract_target_blocked', 'WEB_BLOCKED_URL'],
    ['extract_content_too_large', 'WEB_FETCH_TOO_LARGE'],
    ['extract_unsupported_content', 'WEB_UNSUPPORTED_CONTENT_TYPE'],
    ['extract_timeout', 'WEB_FETCH_TIMEOUT'],
    ['extract_canceled', 'WEB_ABORTED'],
]);
function failure(status, errorCode) {
    const hint = status === 401 || status === 403 ? 'check API key and access permissions'
        : status === 402 ? 'quota exhausted; check account credits or anonymous quota'
            : status === 429 ? 'rate limited; retry later'
                : 'request failed';
    // Never include the request, raw upstream message, or credential in a tool error.
    const code = typeof errorCode === 'string' ? extractErrors.get(errorCode) : undefined;
    return new WebError(`AnySearch HTTP ${status}: ${hint}`, code ?? 'WEB_PROVIDER_ERROR');
}
/** One instance per plugin fiber. No retained key or shared request controller. */
export class AnySearchClient {
    base;
    resolveKey;
    lifetime = new AbortController();
    credentialEpoch = 0;
    blockedUntil = 0;
    constructor(baseURL, resolveKey) {
        const url = URL.parse(baseURL);
        if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
            throw new Error('AnySearch baseURL must be HTTPS without credentials, query or fragment');
        }
        this.base = url.origin + url.pathname.replace(/\/+$/, '');
        this.resolveKey = resolveKey;
    }
    available() {
        return !this.lifetime.signal.aborted && Date.now() >= this.blockedUntil;
    }
    credentialChanged() {
        ++this.credentialEpoch;
        this.blockedUntil = 0;
    }
    dispose() {
        this.lifetime.abort();
    }
    async post(endpoint, payload, timeoutMs, caller) {
        const timeout = new AbortController();
        const signals = [this.lifetime.signal, timeout.signal];
        if (caller)
            signals.push(caller);
        const signal = AbortSignal.any(signals);
        const timer = setTimeout(() => timeout.abort(), timeoutMs);
        // Credential I/O cannot be aborted. Stop waiting now; send() checks again before HTTP.
        const cancelled = Promise.withResolvers();
        const abort = () => cancelled.reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        try {
            signal.throwIfAborted();
            if (!this.available())
                throw new WebError('AnySearch authentication cooldown', 'WEB_PROVIDER_CONFIGURED_UNAVAILABLE');
            const data = await Promise.race([this.send(endpoint, payload, signal), cancelled.promise]);
            signal.throwIfAborted();
            return data;
        }
        catch (error) {
            if (signal.aborted) {
                if (signal.reason === timeout.signal.reason && timeout.signal.aborted) {
                    throw new WebError(`AnySearch ${endpoint} timed out`, endpoint === 'extract' ? 'WEB_FETCH_TIMEOUT' : 'WEB_SEARCH_TIMEOUT');
                }
                throw new WebError('AnySearch request cancelled', 'WEB_ABORTED');
            }
            if (error instanceof WebError)
                throw error;
            throw new WebError(`AnySearch ${endpoint} failed; check credentials and network`, 'WEB_PROVIDER_ERROR');
        }
        finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', abort);
        }
    }
    async send(endpoint, payload, signal) {
        const epoch = this.credentialEpoch;
        const key = (await this.resolveKey())?.trim();
        signal.throwIfAborted();
        const response = await fetch(`${this.base}/v1/${endpoint}`, {
            method: 'POST', redirect: 'error', signal,
            headers: {
                'content-type': 'application/json', accept: 'application/json',
                ...(key ? { authorization: `Bearer ${key}` } : {}),
            },
            body: JSON.stringify(payload),
        });
        if (!signal.aborted && key && epoch === this.credentialEpoch && [401, 403].includes(response.status)) {
            const seconds = Number(response.headers.get('retry-after'));
            const delay = seconds > 0 ? Math.min(seconds, 300) : 30;
            this.blockedUntil = Math.max(this.blockedUntil, Date.now() + delay * 1000);
        }
        let envelope;
        try {
            envelope = await readEnvelope(response);
        }
        catch {
            throw response.ok ? invalidResponse() : failure(response.status, undefined);
        }
        if (!response.ok || envelope.code !== 0)
            throw failure(response.status, envelope.error_code);
        if (!isObject(envelope.data))
            throw invalidResponse();
        return envelope.data;
    }
}
