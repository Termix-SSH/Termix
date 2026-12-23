/** What session sharing asks of core, in memory. */
import { vi } from "vitest";

interface Live {
  id: string;
  userId: string;
  hostId: number;
  hostName: string;
  isConnected: boolean;
}

export const core = {
  live: new Map<string, Live>(),
  hostSharing: new Map<string, unknown>(),
  audits: [] as Array<Record<string, unknown>>,
  /** Users without the "use" permission. */
  barred: new Set<string>(),
  admins: new Set<string>(),
  ended: [] as string[],
  tokens: [] as unknown[][],
  reset() {
    this.live.clear();
    this.hostSharing.clear();
    this.audits = [];
    this.barred.clear();
    this.admins.clear();
    this.ended = [];
    this.tokens = [];
  },
  open(id: string, session: Partial<Live> = {}) {
    this.live.set(id, {
      id,
      userId: "owner",
      hostId: 1,
      hostName: "root@web-01:22",
      isConnected: true,
      ...session,
    });
  },
};

export const serviceRegistry = {
  getServiceImplementation: vi.fn((_name: string, _range: string) => ({
    getSession: (id: string) => core.live.get(id) ?? null,
    ownerEndSession: async (id: string) => {
      core.ended.push(id);
      core.live.delete(id);
    },
    createViewerToken: async (...args: unknown[]) => {
      core.tokens.push(args);
      return `display:${args[2]}`;
    },
  })),
};

export const auditLogger = {
  getAuditUsername: async (id: string) => id,
  getRequestMeta: () => ({ ipAddress: "10.0.0.1", userAgent: "test" }),
  logAudit: async (entry: Record<string, unknown>) => {
    core.audits.push(entry);
  },
};

export const repositoryFactory = {
  createCurrentUserRepository: () => ({
    listAll: async () =>
      ["owner", "anna", "bob"].map((id) => ({
        id,
        username: id,
        passwordHash: "never sent",
      })),
  }),
};

export const pluginSettings = {
  getSetting: async (
    _manifest: unknown,
    _scope: string,
    hostId: string,
    _key: string,
  ) => core.hostSharing.get(hostId) ?? true,
};
