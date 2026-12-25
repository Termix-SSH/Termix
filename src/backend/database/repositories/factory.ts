import { coreTimers } from "../../schedule/timers.js";
import { getDb, getSqlite } from "../db/index.js";
import { resolveDatabaseDialect } from "../db/dialect.js";
import { primeSettingsCache, readCachedSetting } from "./settings-cache.js";
import type { DatabaseContext } from "./database-context.js";
import { AdminHoldRepository } from "./admin-hold-repository.js";
import { ApiKeyRepository } from "./api-key-repository.js";
import { UserInviteRepository } from "./user-invite-repository.js";
import { AccessReviewRepository } from "./access-review-repository.js";
import { AuditLogRepository } from "./audit-log-repository.js";
import { CredentialRepository } from "./credential-repository.js";
import { HostFolderRepository } from "./host-folder-repository.js";
import { HostRepository } from "./host-repository.js";
import { HostResolutionRepository } from "./host-resolution-repository.js";
import { HostSidebarPreferenceRepository } from "./host-sidebar-preference-repository.js";
import { CredentialSidebarPreferenceRepository } from "./credential-sidebar-preference-repository.js";
import { UiPreferenceRepository } from "./ui-preference-repository.js";
import { FrameRegistrationRepository } from "./frame-registration-repository.js";
import { OpenTabRepository } from "./open-tab-repository.js";
import { OperationRepository } from "./operation-repository.js";
import { PluginRepository } from "./plugin-repository.js";
import { PluginStorageRepository } from "./plugin-storage-repository.js";
import { PluginSettingsRepository } from "./plugin-settings-repository.js";
import { HostDefaultsRepository } from "./host-defaults-repository.js";
import { CredentialChangeRepository } from "./credential-change-repository.js";
import { HostSourceRepository } from "./host-source-repository.js";
import { HostUsageRepository } from "./host-usage-repository.js";
import { SmartFolderRepository } from "./smart-folder-repository.js";
import { TrashRepository } from "./trash-repository.js";
import { SavedScheduleRepository } from "./saved-schedule-repository.js";
import { PluginMigrationRepository } from "./plugin-migration-repository.js";
import { PluginInstallCountRepository } from "./plugin-install-count-repository.js";
import { PluginPermissionGrantRepository } from "./plugin-permission-grant-repository.js";
import { UserAuthRepository } from "./user-auth-repository.js";
import { RbacAccessRepository } from "./rbac-access-repository.js";
import { RbacPermissionRepository } from "./rbac-permission-repository.js";
import { RoleRepository } from "./role-repository.js";
import { SessionRepository } from "./session-repository.js";
import { CredentialAccessRepository } from "./credential-access-repository.js";
import { SharedCredentialSecretsRepository } from "./shared-credential-secrets-repository.js";
import { FieldResealRepository } from "./field-reseal-repository.js";
import { FolderAccessRepository } from "./folder-access-repository.js";
import { SettingsRepository } from "./settings-repository.js";
import { HostProtocolAuthRepository } from "./host-protocol-auth-repository.js";
import { SharedHostAuthOverrideRepository } from "./shared-host-auth-override-repository.js";
import { SharedFolderAuthOverrideRepository } from "./shared-folder-auth-override-repository.js";
import { SharedHostSecretsRepository } from "./shared-host-secrets-repository.js";
import { SshCredentialUsageRepository } from "./ssh-credential-usage-repository.js";
import { LoginHistoryRepository } from "./login-history-repository.js";
import { TrustedDeviceRepository } from "./trusted-device-repository.js";
import { UserDataExportRepository } from "./user-data-export-repository.js";
import { UserPreferenceRepository } from "./user-preference-repository.js";
import { UserRepository } from "./user-repository.js";

/**
 * The context every repository runs against.
 *
 * The dialect has to be resolved, not assumed: it is what `returning.ts` reads
 * to decide whether it can ask for RETURNING, and whether an upsert spells
 * itself `onConflictDoUpdate` or `onDuplicateKeyUpdate`. Reporting "sqlite"
 * while connected to MySQL makes the second of those a TypeError on the first
 * write.
 *
 * Both cross-dialect harnesses build a DatabaseContext themselves, so neither
 * exercises this function, see tests/database/repositories/factory-context.
 */
export function createCurrentRepositoryContext(): DatabaseContext {
  return {
    dialect: resolveDatabaseDialect(),
    drizzle: getDb(),
  };
}

/**
 * Raw driver handle for the few synchronous call sites that cannot await,
 * getCurrentSettingValue below, and settings reads during startup. Repositories
 * must not use this: they take a DatabaseContext, which is drizzle-only.
 * Porting to another engine means giving these callers an async path first.
 */
export function getCurrentRepositorySqlite() {
  return getSqlite();
}

/**
 * Synchronous settings read.
 *
 * SQLite can be queried synchronously, so it is read directly and stays
 * authoritative. Other engines have no synchronous query, so the value comes
 * from the cache primed at startup and kept current by SettingsRepository.
 */
export function getCurrentSettingValue(key: string): string | null {
  if (resolveDatabaseDialect() !== "sqlite") {
    return readCachedSetting(key);
  }

  const row = getCurrentRepositorySqlite()
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(key) as { value?: string } | undefined;

  return row?.value ?? null;
}

export function createCurrentAdminHoldRepository(): AdminHoldRepository {
  return new AdminHoldRepository(createCurrentRepositoryContext());
}

export function createCurrentAccessReviewRepository(): AccessReviewRepository {
  return new AccessReviewRepository(createCurrentRepositoryContext());
}

export function createCurrentUserInviteRepository(): UserInviteRepository {
  return new UserInviteRepository(createCurrentRepositoryContext());
}

export function createCurrentApiKeyRepository(): ApiKeyRepository {
  return new ApiKeyRepository(createCurrentRepositoryContext());
}

export function createCurrentAuditLogRepository(): AuditLogRepository {
  return new AuditLogRepository(createCurrentRepositoryContext());
}

export function createCurrentOperationRepository(): OperationRepository {
  return new OperationRepository(createCurrentRepositoryContext());
}

export function createCurrentCredentialRepository(): CredentialRepository {
  return new CredentialRepository(createCurrentRepositoryContext());
}

export function createCurrentHostFolderRepository(): HostFolderRepository {
  return new HostFolderRepository(createCurrentRepositoryContext());
}

export function createCurrentHostRepository(): HostRepository {
  return new HostRepository(createCurrentRepositoryContext());
}

export function createCurrentHostResolutionRepository(): HostResolutionRepository {
  return new HostResolutionRepository(createCurrentRepositoryContext());
}

export function createCurrentSmartFolderRepository(): SmartFolderRepository {
  return new SmartFolderRepository(createCurrentRepositoryContext());
}

export function createCurrentHostUsageRepository(): HostUsageRepository {
  return new HostUsageRepository(createCurrentRepositoryContext());
}

export function createCurrentHostSidebarPreferenceRepository(): HostSidebarPreferenceRepository {
  return new HostSidebarPreferenceRepository(createCurrentRepositoryContext());
}

export function createCurrentCredentialSidebarPreferenceRepository(): CredentialSidebarPreferenceRepository {
  return new CredentialSidebarPreferenceRepository(
    createCurrentRepositoryContext(),
  );
}

export function createCurrentUiPreferenceRepository(): UiPreferenceRepository {
  return new UiPreferenceRepository(createCurrentRepositoryContext());
}

export function createCurrentFrameRegistrationRepository(): FrameRegistrationRepository {
  return new FrameRegistrationRepository(createCurrentRepositoryContext());
}

export function createCurrentOpenTabRepository(): OpenTabRepository {
  return new OpenTabRepository(createCurrentRepositoryContext());
}

export function createCurrentPluginRepository(): PluginRepository {
  return new PluginRepository(createCurrentRepositoryContext());
}

export function createCurrentUserAuthRepository(): UserAuthRepository {
  return new UserAuthRepository(createCurrentRepositoryContext());
}

export function createCurrentPluginPermissionGrantRepository(): PluginPermissionGrantRepository {
  return new PluginPermissionGrantRepository(createCurrentRepositoryContext());
}

export function createCurrentPluginStorageRepository(): PluginStorageRepository {
  return new PluginStorageRepository(createCurrentRepositoryContext());
}

/** For a value written all the time, like how far a job got. */
export function createCurrentLazyPluginStorageRepository(): PluginStorageRepository {
  return new PluginStorageRepository(createCurrentRepositoryContext());
}

export function createCurrentHostDefaultsRepository(): HostDefaultsRepository {
  return new HostDefaultsRepository(createCurrentRepositoryContext());
}

export function createCurrentSavedScheduleRepository(): SavedScheduleRepository {
  return new SavedScheduleRepository(createCurrentRepositoryContext());
}

export function createCurrentCredentialChangeRepository(): CredentialChangeRepository {
  return new CredentialChangeRepository(createCurrentRepositoryContext());
}

export function createCurrentHostSourceRepository(): HostSourceRepository {
  return new HostSourceRepository(createCurrentRepositoryContext());
}

export function createCurrentPluginSettingsRepository(): PluginSettingsRepository {
  return new PluginSettingsRepository(createCurrentRepositoryContext());
}

export function createCurrentPluginInstallCountRepository(): PluginInstallCountRepository {
  return new PluginInstallCountRepository(createCurrentRepositoryContext());
}

export function createCurrentPluginMigrationRepository(): PluginMigrationRepository {
  return new PluginMigrationRepository(createCurrentRepositoryContext());
}

export function createCurrentRbacPermissionRepository(): RbacPermissionRepository {
  return new RbacPermissionRepository(createCurrentRepositoryContext());
}

export function createCurrentRbacAccessRepository(): RbacAccessRepository {
  return new RbacAccessRepository(createCurrentRepositoryContext());
}

export function createCurrentRoleRepository(): RoleRepository {
  return new RoleRepository(createCurrentRepositoryContext());
}

export function createCurrentSessionRepository(): SessionRepository {
  return new SessionRepository(createCurrentRepositoryContext());
}

export function createCurrentFieldResealRepository(): FieldResealRepository {
  return new FieldResealRepository(createCurrentRepositoryContext());
}

export function createCurrentSettingsRepository(): SettingsRepository {
  return new SettingsRepository(createCurrentRepositoryContext());
}

export function createCurrentSharedHostSecretsRepository(): SharedHostSecretsRepository {
  return new SharedHostSecretsRepository(createCurrentRepositoryContext());
}

export function createCurrentHostProtocolAuthRepository(): HostProtocolAuthRepository {
  return new HostProtocolAuthRepository(createCurrentRepositoryContext());
}

export function createCurrentSharedHostAuthOverrideRepository(): SharedHostAuthOverrideRepository {
  return new SharedHostAuthOverrideRepository(createCurrentRepositoryContext());
}

export function createCurrentSharedFolderAuthOverrideRepository(): SharedFolderAuthOverrideRepository {
  return new SharedFolderAuthOverrideRepository(
    createCurrentRepositoryContext(),
  );
}

export function createCurrentSshCredentialUsageRepository(): SshCredentialUsageRepository {
  return new SshCredentialUsageRepository(createCurrentRepositoryContext());
}

export function createCurrentLoginHistoryRepository(): LoginHistoryRepository {
  return new LoginHistoryRepository(createCurrentRepositoryContext());
}

export function createCurrentTrustedDeviceRepository(): TrustedDeviceRepository {
  return new TrustedDeviceRepository(createCurrentRepositoryContext());
}

export function createCurrentUserDataExportRepository(): UserDataExportRepository {
  return new UserDataExportRepository(createCurrentRepositoryContext());
}

export function createCurrentUserPreferenceRepository(): UserPreferenceRepository {
  return new UserPreferenceRepository(createCurrentRepositoryContext());
}

export function createCurrentUserRepository(): UserRepository {
  return new UserRepository(createCurrentRepositoryContext());
}

export function createCurrentFolderAccessRepository(): FolderAccessRepository {
  return new FolderAccessRepository(createCurrentRepositoryContext());
}

export function createCurrentCredentialAccessRepository(): CredentialAccessRepository {
  return new CredentialAccessRepository(createCurrentRepositoryContext());
}

export function createCurrentSharedCredentialSecretsRepository(): SharedCredentialSecretsRepository {
  return new SharedCredentialSecretsRepository(
    createCurrentRepositoryContext(),
  );
}

/**
 * Loads the settings cache. Must run during startup on engines without a
 * synchronous read, before anything calls getCurrentSettingValue.
 */
export async function primeCurrentSettingsCache(): Promise<void> {
  const rows = await createCurrentSettingsRepository().listAll();
  primeSettingsCache(rows);
}

/**
 * How often a replica re-reads the settings table.
 *
 * Override with SETTINGS_CACHE_REFRESH_SECONDS; 0 disables the refresh.
 */
const REFRESH_SECONDS_ENV = "SETTINGS_CACHE_REFRESH_SECONDS";
const DEFAULT_REFRESH_SECONDS = 30;

let stopRefresh: (() => void) | null = null;

/**
 * Keeps the settings cache from drifting on a multi-replica deployment.
 *
 * The cache is per-process and updated in the process that writes. That is
 * enough for SQLite, where there is only ever one process. On Postgres and
 * MySQL, which exist here precisely so more than one instance can share the
 * data, a setting changed on one replica would otherwise never reach the
 * others, because the synchronous read has no way to go back to the database.
 *
 * Periodic re-priming does not make the value immediately consistent. It bounds
 * how long it can be wrong, which is the difference between a setting that
 * takes effect on the next tick and one that takes effect at the next restart.
 */
export function startSettingsCacheRefresh(
  env = process.env,
  refresh: () => Promise<void> = primeCurrentSettingsCache,
): void {
  if (stopRefresh) return;

  const seconds = refreshIntervalSeconds(env);
  if (seconds === null) return;

  stopRefresh = coreTimers.every(seconds * 1000, () =>
    refresh().catch(() => {
      // A failed refresh leaves the previous values in place, which is the
      // right outcome: a transient database blip should not blank the cache.
      // Every caller reads a missing setting as "use the default", so an empty
      // cache would silently revert configuration across the deployment.
    }),
  );
}

/** The configured interval, or null when refreshing is switched off. */
export function refreshIntervalSeconds(env = process.env): number | null {
  const seconds = Number(env[REFRESH_SECONDS_ENV] ?? DEFAULT_REFRESH_SECONDS);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** Test seam. */
export function stopSettingsCacheRefresh(): void {
  stopRefresh?.();
  stopRefresh = null;
}

export function createCurrentTrashRepository(): TrashRepository {
  return new TrashRepository(createCurrentRepositoryContext());
}
