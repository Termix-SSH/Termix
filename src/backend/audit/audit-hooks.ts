export interface AuditHookEntry extends AuditLogParams {
  timestamp: Date;
  /** Set once the line is stored. */
  id?: number;
  hash?: string;
  prevHash?: string;
}

type AuditHook = (entry: AuditHookEntry) => void;

const hooks = new Set<AuditHook>();

/** Registers a listener for accepted audit lines. Returns the remover. */
export function onAuditEntry(hook: AuditHook): () => void {
  hooks.add(hook);
  return () => {
    hooks.delete(hook);
  };
}

/** Never throws and never waits: a hook cannot delay the audited action. */
export function emitAuditEntry(
  params: AuditLogParams,
  stored?: { id: number; hash: string; prevHash: string },
): void {
  if (hooks.size === 0) return;
  const entry: AuditHookEntry = {
    ...params,
    ...(stored ?? {}),
    timestamp: new Date(),
  };
  for (const hook of hooks) {
    queueMicrotask(() => {
      try {
        hook(entry);
      } catch {
        // a plugin hook must not break auditing
      }
    });
  }
}
export interface AuditLogParams {
  // Null when no user acted (a plugin starting up, background work): the
  // column references users.id, so anything else would be refused.
  userId: string | null;
  username: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  resourceName?: string;
  details?: string;
  ipAddress?: string;
  userAgent?: string;
  success: boolean;
  errorMessage?: string;
}
