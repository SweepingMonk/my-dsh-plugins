export function forgeFailure(failure) {
    const code = failure.code === 'missing' ? 'tool-missing'
        : failure.code === 'timeout' ? 'unavailable' : failure.code;
    return { code, message: failure.message };
}
export function actionFailure(failure) {
    if (failure.code === 'unauthenticated')
        return { code: 'unauthenticated', message: failure.message };
    if (failure.unknown || failure.code === 'timeout')
        return { code: 'unknown', message: failure.message };
    return { code: 'failed', message: failure.message };
}
export function reviewFailure(failure) {
    return { ok: false, code: actionFailure(failure).code === 'unknown' ? 'unknown' : 'failed', message: failure.message };
}
export function unavailable(message) {
    return { code: 'unavailable', message, unknown: false };
}
