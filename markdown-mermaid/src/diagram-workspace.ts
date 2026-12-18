/** Borrow a node from the requesting fence for exactly one serial engine call.
 * mount(ticket) asks React to render a temporary sibling; its ref acknowledges
 * the commit. Cancellation can skip that wait, never an engine already running.
 */
export interface DiagramWorkspaceTicket<Node = HTMLElement> {
  ref(element: Node | null): void;
}

export async function withDiagramWorkspace<Node = HTMLElement, Result = unknown>(
  mount: (ticket: DiagramWorkspaceTicket<Node> | null) => void,
  signal: AbortSignal,
  render: (node: Node) => Result | Promise<Result>,
): Promise<Result | undefined> {
  if (signal.aborted) return;
  let attach!: () => void;
  let detach!: () => void;
  const attached = new Promise<void>(resolve => { attach = resolve; });
  const detached = new Promise<void>(resolve => { detach = resolve; });
  let node: Node | null = null;
  let closing = false;
  const ticket: DiagramWorkspaceTicket<Node> = {
    ref(element: Node | null) {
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
