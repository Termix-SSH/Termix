import type {
  PluginSyncHost,
  SyncLinkInfo,
} from "../../plugins/sdk/backend.js";
import { SyncEngine } from "./engine.js";
import type { EngineLog } from "./engine-parts.js";

/**
 * One engine per linked account, so every server syncs into its own replica
 * user. Only the active account's link is handed to the app's main process,
 * since that is the server the window talks to.
 */
export class EngineManager {
  private readonly engines = new Map<string, SyncEngine>();

  constructor(
    private readonly host: PluginSyncHost,
    private readonly log: EngineLog,
  ) {}

  /** Tells the main process how to reach the link, when it is the active one. */
  applyProxy = async (link: SyncLinkInfo | null): Promise<void> => {
    if (!link) return;
    const active = await this.host.accounts.activeId();
    if (active === link.userId) await this.host.desktop.applyProxy(link);
  };

  /** The active account's link, or nothing when it has none. */
  async applyActiveProxy(): Promise<void> {
    await this.host.desktop.applyProxy(await this.host.links.get());
  }

  engineFor(userId: string): SyncEngine {
    let engine = this.engines.get(userId);
    if (!engine) {
      engine = new SyncEngine(
        this.host,
        {
          get: () => this.host.links.get(userId),
          update: (patch) => this.host.links.update(patch, userId),
        },
        this.log,
        this.applyProxy,
      );
      this.engines.set(userId, engine);
      engine.start();
    }
    return engine;
  }

  /** Starts an engine for every link that exists. */
  async startAll(): Promise<void> {
    for (const link of await this.host.links.list())
      this.engineFor(link.userId);
  }

  /**
   * Does work on an account's data while nothing syncs it. The Sync page asks
   * for the engine every few seconds, so the stopped one stays in its place
   * until the work is done.
   */
  async whileStopped<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const engine = this.engineFor(userId);
    engine.reset();
    await engine.stop();
    try {
      return await work();
    } finally {
      this.engines.delete(userId);
    }
  }

  async stopAll(): Promise<void> {
    const engines = [...this.engines.values()];
    this.engines.clear();
    await Promise.all(engines.map((engine) => engine.stop()));
  }
}
