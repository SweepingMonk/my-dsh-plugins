import type { DiagramArtifact } from '../src/diagram-renderer.ts';
import type {
  DiagramErrorReason,
  DiagramInput,
  DiagramSession,
  DiagramSessionSnapshot,
} from '../src/diagram-session.ts';

/**
 * Test-side view of the lifecycle union. Each test asserts the expected
 * transition first, then inspects the fields that transition must publish.
 */
export type TestSnapshot<Key> = DiagramSessionSnapshot<Key> & {
  readonly input: DiagramInput<Key>;
  readonly artifact: DiagramArtifact;
  readonly renderedCode: string;
  readonly reason: DiagramErrorReason;
  readonly message: string;
};

export function snapshotOf<Key>(session: DiagramSession<Key>): TestSnapshot<Key> {
  return session.getSnapshot() as TestSnapshot<Key>;
}
