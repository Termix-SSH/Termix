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

  /** Once this is done the account's engine writes nothing any more. */
  async stop(userId: string): Promise<void> {
    const engine = this.engines.get(userId);
    if (!engine) return;
    this.engines.delete(userId);
    engine.reset();
    await engine.stop();
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.engines.keys()].map((id) => this.stop(id)));
  }

  has(userId: string): boolean {
    return this.engines.has(userId);
  }
}
