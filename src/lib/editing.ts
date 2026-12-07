/**
 * Pending in-place edits (e.g. a cell editor the user is still typing in).
 * Components with an open editor register a committer; Save, Quit, Close and
 * sheet switches call `commitPendingEdits()` first so typed text is never lost.
 */
type Committer = () => void;

const committers = new Set<Committer>();

/** Register a function that commits an open editor. Returns an unregister function. */
export function registerPendingEdit(commit: Committer): () => void {
  committers.add(commit);
  return () => {
    committers.delete(commit);
  };
}

/** Commit every open editor (synchronously, through the store's normal `apply`). */
export function commitPendingEdits(): void {
  for (const c of [...committers]) {
    try {
      c();
    } catch {
      /* a failing editor must not block saving */
    }
  }
}
