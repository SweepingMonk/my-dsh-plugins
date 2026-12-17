/** Borrow a node from the requesting fence for exactly one serial engine call.
 * mount(ticket) asks React to render a temporary sibling; its ref acknowledges
 * the commit. Cancellation can skip that wait, never an engine already running.
 */
export async function withDiagramWorkspace(mount, signal, render) {
  if (signal.aborted) return;
  let attach, detach;
  const attached = new Promise(resolve => { attach = resolve; });
  const detached = new Promise(resolve => { detach = resolve; });
  let node = null;
  let closing = false;
  const ticket = {
    ref(element) {
      node = element;
      if (element) attach();
      else if (closing) detach();
    },
  };
  signal.addEventListener('abort', attach, { once: true });
  try {
    mount(ticket);
    await attached;
    if (signal.aborted) return;
    if (!node) throw new Error('Diagram workspace was detached');
    return await render(node);
  } finally {
    signal.removeEventListener('abort', attach);
    closing = true;
    mount(null);
    // React may already have detached the fence during engine execution.
    if (node) await detached;
  }
}
