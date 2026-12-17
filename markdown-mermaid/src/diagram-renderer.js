/**
 * Serialize diagram rendering without depending on a browser or UI framework.
 *
 * renderSvg(request, isActive, signal) receives the original request and may check
 * isActive() before touching adapter-owned state; it becomes false on cancellation
 * or outcome delivery. Its promise must cover the entire engine operation:
 * cancellation does not stop it or free its queue slot.
 * Only the engine is serialized. Preparing a candidate runs outside the queue,
 * with the renderer retaining ownership until it resolves the task as ready.
 *
 * submit(request, priority) returns a task. Priority changes and cancelIfQueued
 * affect waiting tasks only; same-priority tasks keep their submission order.
 * result always resolves to
 * { status: 'cancelled' }, { status: 'error', error: Error }, or a ready result
 * { status: 'ready', artifact: { value, release() } }. Cancellation settles a pending result
 * immediately, skips queued work, and suppresses late success/failure. A ready
 * lease transfers URL ownership to its consumer: cancel() cannot revoke it;
 * release() revokes it at most once (even if the revoke adapter throws).
 */
export function createDiagramRenderer({ renderSvg, createImageUrl, revokeImageUrl, decodeImage, yieldToMain }) {
  const waiting = new Set();
  const rank = { live: 0, visible: 1, nearby: 2 };
  let busy = false;

  async function drain() {
    while (waiting.size) {
      // Re-select after yielding: the reader may have scrolled or switched chats.
      let next;
      for (const entry of waiting) {
        if (!next || rank[entry.priority] < rank[next.priority]) next = entry;
        if (next.priority === 'live') break;
      }
      waiting.delete(next);
      // Cancellation settles the consumer early, never the engine slot.
      await next.run();
      if (waiting.size && yieldToMain) {
        try {
          await yieldToMain();
        } catch {
          // A scheduler tied to an aborted browser task must not stall the queue.
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
    }
    busy = false;
  }

  return {
    submit(request, priority = 'visible') {
      let settled = false;
      let candidate = null;
      let controller;
      let resolveResult;
      const result = new Promise(resolve => { resolveResult = resolve; });
      const isActive = () => !settled;
      const finish = outcome => {
        if (settled) return;
        settled = true;
        resolveResult(outcome);
      };

      const fail = error => finish({
        status: 'error',
        error: error instanceof Error
          ? error
          : new Error(typeof error === 'string' ? error : 'Diagram rendering failed', { cause: error }),
      });

      const prepare = async svg => {
        const value = createImageUrl(svg);
        let released = false;
        const artifact = Object.freeze({
          value,
          release() {
            if (released) return;
            released = true;
            revokeImageUrl(value);
          },
        });
        if (!isActive()) return artifact.release();
        candidate = artifact;
        try {
          if (decodeImage) await decodeImage(value);
        } catch (error) {
          if (!isActive()) return;
          candidate = null;
          artifact.release();
          finish({ status: 'error', reason: 'display', error });
          return;
        }
        if (!isActive()) return;
        candidate = null;
        finish({ status: 'ready', artifact });
      };

      const run = async () => {
        try {
          controller = new AbortController();
          const svg = await renderSvg(request, isActive, controller.signal);
          // Never await image decoding in drain().
          if (isActive()) void prepare(svg).catch(fail);
        } catch (error) {
          fail(error);
        } finally {
          controller = null;
        }
      };

      const entry = { priority, run };
      waiting.add(entry);
      if (!busy) {
        busy = true;
        queueMicrotask(drain);
      }
      return {
        setPriority(value) { entry.priority = value; },
        cancelIfQueued() {
          if (!waiting.delete(entry)) return false;
          finish({ status: 'cancelled' });
          return true;
        },
        cancel() {
          waiting.delete(entry);
          finish({ status: 'cancelled' });
          controller?.abort();
          candidate?.release();
          candidate = null;
        },
        result,
      };
    },
  };
}
