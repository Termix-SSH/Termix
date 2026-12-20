/**
 * Installing, updating, uninstalling and switching plugins at runtime.
 *
 * Plugins come from the official registry, plus the community and custom
 * registries an admin turned on (see registries.ts). With developer mode on,
 * an admin can also install a .tmxplug from a file; that skips the download,
 * sha256 and signature checks and stays marked unverified. Termix ships no
 * plugins; ones staged in dist/plugins (development and test runs) can still
 * be uninstalled: their files are deleted and the id is recorded in the
 * settings table, so the staged copy is ignored from then on.
 */

export {
  PluginManageError,
  UNVERIFIED_TIER,
  applyStoredPluginChoices,
  isLinkedDesktop,
  readUninstalled,
  serialized,
} from "./manage/common.js";
export { listRegistry } from "./manage/registry-list.js";
export {
  enablePluginWithConsent,
  planStateChange,
  retryBlockedDependents,
  setPluginState,
} from "./manage/state.js";
export {
  bringBackPlugin,
  installPlugin,
  loadOfficialMirror,
  switchPluginRegistry,
  uninstallPlugin,
  updateAllPlugins,
  updatePlugin,
} from "./manage/install.js";
export {
  deletePluginData,
  getDeveloperMode,
  getPluginChangelog,
  getPluginDataSummary,
  readReleaseNotes,
  setAllPluginChannels,
  setDeveloperMode,
  setPluginOptions,
} from "./manage/options.js";
export {
  MAX_UPLOAD_BYTES,
  installUpload,
  reloadBundledPlugin,
  resetUploads,
  restoreBundledPlugin,
  stageUpload,
} from "./manage/upload.js";
