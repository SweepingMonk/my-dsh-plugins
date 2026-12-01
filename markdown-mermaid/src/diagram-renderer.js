/**
 * Serialize diagram rendering without depending on a browser or UI framework.
 *
 * renderSvg(request, isActive) receives the original request and may check
 * isActive() before touching adapter-owned state; it becomes false on cancellation
 * or outcome delivery. Its promise must cover the entire engine operation:
 * cancellation does not stop it or free its queue slot.
 * createImageUrl(svg) and revokeImageUrl(url) are synchronous adapters.
 *
 * submit(request) returns { cancel(), result }. result always resolves to
 * { status: 'cancelled' }, { status: 'error', error: Error }, or a ready lease
 * { status: 'ready', url, release() }. Cancellation settles a pending result
 * immediately, skips queued work, and suppresses late success/failure. A ready
 * lease transfers URL ownership to its consumer: cancel() cannot revoke it;
 * release() revokes it at most once (even if the revoke adapter throws).
 */
export function createDiagramRenderer({ renderSvg, createImageUrl, revokeImageUrl }) {
  let tail = Promise.resolve();

  return {
    submit(request) {
      let settled = false;
      let resolveResult;
      const result = new Promise(resolve => { resolveResult = resolve; });
      const isActive = () => !settled;
      const finish = outcome => {
        if (settled) return;
        settled = true;
        resolveResult(outcome);
      };

      const run = async () => {
        if (!isActive()) return;
        try {
          const svg = await renderSvg(request, isActive);
          if (!isActive()) return;

          const url = createImageUrl(svg);
          // A synchronous adapter can re-enter cancel() before returning its URL.
          if (!isActive()) {
            revokeImageUrl(url);
            return;
          }

          let released = false;
          finish({
            status: 'ready',
            url,
            release() {
              if (released) return;
              released = true;
              revokeImageUrl(url);
            },
          });
        } catch (error) {
          // Also consumes late rejection and cleanup failure after cancellation.
          if (!isActive()) return;
          finish({
            status: 'error',
            error: error instanceof Error
              ? error
              : new Error(typeof error === 'string' ? error : 'Diagram rendering failed', { cause: error }),
          });
        }
      };

      // The queue follows engine completion, not the independently settled result.
      // run consumes failures so one request can never poison the next queue slot.
      tail = tail.then(run);
      return {
        cancel() { finish({ status: 'cancelled' }); },
        result,
      };
    },
  };
}
