/**
 * Runs the bytedcli command-line tool with a scrubbed, non-interactive environment and reads its JSON envelope.
 *
 * The runner is an injectable seam: tests replace the process with a scripted runner, while production code uses
 * `node:child_process.execFile` without a shell.
 */
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function clip(text, limit = 800) {
    return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}
function abortReason(signal) {
    if (signal.reason instanceof Error)
        return signal.reason;
    const error = new Error('The operation was aborted');
    error.name = 'AbortError';
    return error;
}
/** The parent environment without variables whose names could carry credentials. */
function childEnvironment() {
    const env = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (value === undefined)
            continue;
        if (/KEY|PASSWORD|SECRET|TOKEN/i.test(key))
            continue;
        env[key] = value;
    }
    env.NO_COLOR = '1';
    env.CLICOLOR = '0';
    return env;
}
function classifyText(text) {
    const lower = text.toLowerCase();
    if (/(unauth|not logged|login required|please log.?in|未登录|请登录|unauthori[sz]ed|authentication|401)/.test(lower)) {
        return 'unauthenticated';
    }
    if (/(not.?found|does not exist|no such|404)/.test(lower))
        return 'not-found';
    if (/(rate.?limit|too many requests|429)/.test(lower))
        return 'rate-limited';
    if (/(too.?large|payload too large|max.*(bytes|size)|exceed.*(limit|size)|size limit)/.test(lower))
        return 'too-large';
    return 'unavailable';
}
function messageOf(outcome) {
    const stdout = outcome.stdout.trim();
    let envelope;
    if (stdout !== '') {
        try {
            envelope = JSON.parse(stdout);
        }
        catch {
            // Not an envelope; fall through to stderr.
        }
    }
    if (isRecord(envelope) && envelope.status === 'error' && isRecord(envelope.error)) {
        const code = typeof envelope.error.code === 'string' ? envelope.error.code : '';
        const message = typeof envelope.error.message === 'string' ? envelope.error.message : '';
        const combined = [code, message].filter(Boolean).join(': ');
        if (combined !== '')
            return clip(combined);
    }
    const tail = (outcome.stderr.trim() || stdout)
        .split('\n')
        .map(line => line.trim())
        .filter(line => line !== '')
        .slice(-3)
        .join(' ');
    if (tail !== '')
        return clip(tail);
    return outcome.exitCode === null ? 'bytedcli ended without an exit code' : `bytedcli exited with code ${outcome.exitCode}`;
}
function fail(code, message, unknown = false) {
    return { ok: false, failure: { code, message: clip(message), unknown } };
}
/** Read a raw Codebase API error body without exposing its response headers or credential material. */
function rawApiError(value) {
    if (!isRecord(value) || !isRecord(value.ResponseMetadata) || !isRecord(value.ResponseMetadata.Error))
        return undefined;
    const error = value.ResponseMetadata.Error;
    return {
        code: typeof error.Code === 'string' ? error.Code : '',
        message: typeof error.Message === 'string' ? error.Message : '',
    };
}
/** Interpret a completed invocation. */
export function interpretOutcome(outcome) {
    if (outcome.timedOut === true)
        return fail('timeout', 'bytedcli timed out', true);
    if (outcome.tooLarge === true)
        return fail('too-large', 'bytedcli output exceeded the configured size limit');
    if (outcome.spawnError !== undefined) {
        const code = outcome.spawnError.code;
        if (code === 'ENOENT')
            return fail('missing', 'bytedcli was not found');
        if (code === 'EACCES' || code === 'EPERM')
            return fail('unavailable', 'bytedcli could not be executed (permission denied)');
        return fail('unavailable', `bytedcli could not start: ${String(outcome.spawnError.message)}`);
    }
    let envelope;
    try {
        envelope = JSON.parse(outcome.stdout);
    }
    catch {
        return fail('unavailable', messageOf(outcome), outcome.exitCode === null || outcome.signal != null);
    }
    if (isRecord(envelope) && envelope.status === 'success' && outcome.exitCode === 0) {
        return { ok: true, value: envelope.data };
    }
    const message = messageOf(outcome);
    return fail(classifyText(message), message, outcome.exitCode === null || outcome.signal != null);
}
/** Interpret a raw `codebase api` response, including logical errors returned with HTTP 200 and exit code 0. */
export function interpretRawOutcome(outcome) {
    if (outcome.timedOut === true)
        return fail('timeout', 'bytedcli timed out', true);
    if (outcome.tooLarge === true)
        return fail('too-large', 'bytedcli output exceeded the configured size limit');
    if (outcome.spawnError !== undefined) {
        const code = outcome.spawnError.code;
        if (code === 'ENOENT')
            return fail('missing', 'bytedcli was not found');
        if (code === 'EACCES' || code === 'EPERM')
            return fail('unavailable', 'bytedcli could not be executed (permission denied)');
        return fail('unavailable', `bytedcli could not start: ${String(outcome.spawnError.message)}`);
    }
    let body;
    try {
        body = JSON.parse(outcome.stdout);
    }
    catch {
        return fail('unavailable', messageOf(outcome), outcome.exitCode === null || outcome.signal != null);
    }
    const error = rawApiError(body);
    if (error !== undefined) {
        const message = clip([error.code, error.message].filter(Boolean).join(': ') || 'Codebase API returned an error');
        return fail(classifyText(message), message, outcome.exitCode === null || outcome.signal != null);
    }
    if (outcome.exitCode === 0)
        return { ok: true, value: body };
    const message = messageOf(outcome);
    return fail(classifyText(message), message, outcome.exitCode === null || outcome.signal != null);
}
/** The real runner: no shell, bounded output, internal timeout plus the caller's signal. */
function execRunner(options) {
    return (argv, signal) => new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(abortReason(signal));
            return;
        }
        let timedOut = false;
        const control = new AbortController();
        const timer = setTimeout(() => {
            timedOut = true;
            control.abort();
        }, options.timeoutMs);
        const onAbort = () => { control.abort(); };
        signal.addEventListener('abort', onAbort, { once: true });
        execFile(argv[0], argv.slice(1), {
            cwd: homedir(),
            env: childEnvironment(),
            encoding: 'utf8',
            maxBuffer: options.maxOutputBytes,
            signal: control.signal,
            windowsHide: true,
        }, (error, stdout, stderr) => {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
            if (signal.aborted) {
                reject(abortReason(signal));
                return;
            }
            const text = typeof stdout === 'string' ? stdout : '';
            const errors = typeof stderr === 'string' ? stderr : '';
            if (timedOut) {
                resolve({ exitCode: null, stdout: text, stderr: errors, timedOut: true });
                return;
            }
            if (error !== null) {
                const rawCode = error.code;
                const rawSignal = error.signal;
                if (rawCode === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
                    resolve({ exitCode: null, stdout: text, stderr: errors, tooLarge: true });
                    return;
                }
                if (rawCode === 'ENOENT' || rawCode === 'EACCES' || rawCode === 'EPERM') {
                    resolve({ exitCode: null, stdout: text, stderr: errors, spawnError: error });
                    return;
                }
                resolve({
                    exitCode: typeof rawCode === 'number' ? rawCode : null,
                    stdout: text,
                    stderr: errors,
                    ...(typeof rawSignal === 'string' ? { signal: rawSignal } : {}),
                });
                return;
            }
            resolve({ exitCode: 0, stdout: text, stderr: errors });
        });
    });
}
/** Build the CLI adapter. One instance is shared by the provider's calls; it owns no mutable state. */
export function createBytedcli(options) {
    const run = options.run ?? execRunner(options);
    return {
        async json(args, signal) {
            signal.throwIfAborted();
            let outcome;
            try {
                outcome = await run([options.command, '--json', ...args], signal);
            }
            catch (error) {
                signal.throwIfAborted();
                return fail('unavailable', error instanceof Error ? error.message : String(error));
            }
            signal.throwIfAborted();
            return interpretOutcome(outcome);
        },
        async raw(args, signal) {
            signal.throwIfAborted();
            let outcome;
            try {
                outcome = await run([options.command, '--json', 'codebase', 'api', ...args], signal);
            }
            catch (error) {
                signal.throwIfAborted();
                return fail('unavailable', error instanceof Error ? error.message : String(error));
            }
            signal.throwIfAborted();
            return interpretRawOutcome(outcome);
        },
    };
}
