/**
 * The frontend contract: what a plugin's frontend entry receives, and the
 * hooks its components use.
 *
 * A plugin frontend is `src/frontend/index.tsx` exporting `activate(app)` and
 * optionally `deactivate()`. Everything it contributes goes through `app`, and
 * everything registered there is removed when the plugin is disabled, without
 * a page reload.
 *
 * This module has no runtime dependencies. The hooks delegate to a host that
 * core installs at startup (`__setPluginHost`), because React, i18next and the
 * shell's state all live in core and must be one instance across the shell
 * and every plugin bundle.
 */

export type { TranslateFn } from "./app.js";
export type { KeybindingAction } from "./palette-and-keys.js";
export type { HostSshOptions } from "../../types/ssh-options.js";
export type { PluginManifest } from "../../backend/plugins/sdk/manifest.js";
export { HOST_PROTOCOL_SECRET_KEPT } from "./hosts.js";
export type {
  Disposer,
  PluginHostRecord,
  QuickConnectLogin,
  HostProtocolAuthType,
  HostProtocolAuthSummary,
  HostProtocolAuthForm,
} from "./hosts.js";
export type {
  PluginTabRecord,
  HostDraft,
  ShellApi,
  ShellTabState,
  ShellController,
  SettingsChangeRequest,
  SettingsChangeResult,
} from "./shell.js";
export type {
  RailItemContribution,
  PanelProps,
  TabHandle,
  TabProps,
  StandaloneViewProps,
  HostEditorSectionProps,
  HostActionContribution,
} from "./contributions.js";
export type { QuickConnectField, QuickConnectOptions } from "./protocols.js";
export type {
  DataTone,
  DataBar,
  DataStat,
  DataValue,
  DataResult,
} from "./host-data.js";
export type {
  PaletteItem,
  KeybindingActionEditorProps,
  KeybindingRunContext,
  KeybindingDefaultContribution,
} from "./palette-and-keys.js";
export type {
  DashboardCardProps,
  ExtensionContribution,
  SettingsComponentProps,
  CompanionDefaults,
  CompanionProps,
  SlotContribution,
} from "./views.js";
export type {
  OnboardingMode,
  OnboardingSection,
  OnboardingStepProps,
  LoginMethodUIProps,
  MFAPromptMode,
  SecondFactorUIProps,
} from "./sign-in.js";
export type { PluginApiClient, TermixApp, FrontendModule } from "./app.js";
export { __setPluginHost } from "./bridge.js";
export type {
  SettingsScope,
  SettingsState,
  PluginHostBridge,
} from "./bridge.js";
export {
  useTranslation,
  usePermission,
  useSettings,
  useHost,
  useHosts,
  useHostStatus,
  useCurrentUser,
  useShell,
  useToast,
  logActivity,
  notifyHostsChanged,
  getHostPassword,
  patchOpenTab,
  getCustomKeybindings,
  runKeybindingAction,
  getClientPreference,
  setClientPreference,
  usePluginApi,
  usePluginApiFor,
  usePluginUiPreferences,
  useTabs,
  useSlotContributions,
  useHostActions,
  useActivityTypes,
  activityTarget,
  useExtensions,
  getExtension,
  usePluginComponent,
  invokeAction,
} from "./hooks.js";
export { useConnectionRetry } from "./connection-retry.js";
