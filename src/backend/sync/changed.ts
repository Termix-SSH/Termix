/**
 * Says core changed synced rows outside a request, so the change feed looks at
 * them again.
 */

let listener: (() => void) | null = null;

export function onSyncedRowsChanged(next: () => void): void {
  listener = next;
}

export function syncedRowsChanged(): void {
  listener?.();
}
