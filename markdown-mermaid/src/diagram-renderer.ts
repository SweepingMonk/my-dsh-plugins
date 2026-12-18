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
export type DiagramPriority = 'live' | 'visible' | 'nearby';

export interface DiagramArtifact {
  readonly value: string;
  release(): void;
}

export type DiagramResult =
  | { status: 'cancelled' }
  | { status: 'ready'; artifact: DiagramArtifact }
  | { status: 'error'; reason?: 'display'; error: unknown };

export interface DiagramTask {
  setPriority(priority: DiagramPriority): void;
  cancelIfQueued(): boolean;
  cancel(): void;
  result: Promise<DiagramResult>;
}

export interface DiagramRendererDependencies<Request> {
  renderSvg(
    request: Request,
    isActive: () => boolean,
    signal: AbortSignal,
  ): string | undefined | Promise<string | undefined>;
  createImageUrl(svg: string): string;
  revokeImageUrl(url: string): void;
  decodeImage?(url: string): Promise<unknown> | void;
  yieldToMain?(): Promise<unknown>;
}

export interface DiagramRenderer<Request> {
  submit(request: Request, priority?: DiagramPriority): DiagramTask;
}

interface QueueEntry {
  priority: DiagramPriority;
  run(): Promise<void>;
}

export function createDiagramRenderer<Request>(
  { renderSvg, createImageUrl, revokeImageUrl, decodeImage, yieldToMain }: DiagramRendererDependencies<Request>,
): DiagramRenderer<Request> {
  const waiting = new Set<QueueEntry>();
  const rank: Record<DiagramPriority, number> = { live: 0, visible: 1, nearby: 2 };
  let busy = false;

  async function drain(): Promise<void> {
    while (waiting.size) {
      // Re-select after yielding: the reader may have scrolled or switched chats.
      let next: QueueEntry | undefined;
      for (const entry of waiting) {
        if (!next || rank[entry.priority] < rank[next.priority]) next = entry;
        if (next.priority === 'live') break;
      }
      if (!next) break;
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
    submit(request: Request, priority: DiagramPriority = 'visible'): DiagramTask {
      let settled = false;
      let candidate: DiagramArtifact | null = null;
      let controller: AbortController | null = null;
      let resolveResult!: (outcome: DiagramResult) => void;
      const result = new Promise<DiagramResult>(resolve => { resolveResult = resolve; });
      const isActive = () => !settled;
      const finish = (outcome: DiagramResult): void => {
        if (settled) return;
        settled = true;
        resolveResult(outcome);
      };

      const fail = (error: unknown): void => finish({
        status: 'error',
        error: error instanceof Error
          ? error
          : new Error(typeof error === 'string' ? error : 'Diagram rendering failed', { cause: error }),
      });

      const prepare = async (svg: string): Promise<void> => {
        const value = createImageUrl(svg);
        let released = false;
        const artifact: DiagramArtifact = Object.freeze({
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

      const run = async (): Promise<void> => {
        try {
          controller = new AbortController();
          const svg = await renderSvg(request, isActive, controller.signal);
          // Never await image decoding in drain().
          if (isActive() && svg !== undefined) void prepare(svg).catch(fail);
        } catch (error) {
          fail(error);
        } finally {
          controller = null;
        }
      };

      const entry: QueueEntry = { priority, run };
      waiting.add(entry);
      if (!busy) {
        busy = true;
        queueMicrotask(drain);
      }
      return {
        setPriority(value: DiagramPriority): void { entry.priority = value; },
        cancelIfQueued(): boolean {
          if (!waiting.delete(entry)) return false;
          finish({ status: 'cancelled' });
          return true;
        },
        cancel(): void {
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
