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

export type { HostSshOptions } from "../../types/ssh-options.js";
export type { PluginManifest } from "../../backend/plugins/sdk/manifest.js";
export { HOST_PROTOCOL_SECRET_KEPT } from "./hosts.js";
export type {
  Disposer,
  IconComponent,
  PluginHostRecord,
  HostAuthOverrideSummary,
  QuickConnectLogin,
  HostProtocolAuthType,
  HostProtocolAuthSummary,
  HostProtocolAuthForm,
} from "./hosts.js";
export type {
  PluginTabRecord,
  OpenTabOptions,
  HostDraft,
  ShellApi,
  DeepLinkEvent,
  ConfirmRequest,
  TabsApi,
  LayoutContribution,
  ShellTabState,
  ShellDockState,
  ShellController,
} from "./shell.js";
export type {
  RailItemContribution,
  PanelProps,
  PanelOptions,
  TabHandle,
  TabProps,
  StandaloneViewProps,
  TabOptions,
  HostEditorSectionProps,
  HostEditorSectionContribution,
  HostActionContribution,
} from "./contributions.js";
export type {
  QuickConnectField,
  QuickConnectOptions,
  HostProtocolContribution,
} from "./protocols.js";
export type {
  DataTone,
  DataBadgeVariant,
  DataBar,
  DataStat,
  DataValue,
  DataResult,
  HostBadgeContribution,
  HostStatusIndicatorContribution,
  HostIconContribution,
  HostEditorToolbarItemContribution,
  HostTreeChildrenContribution,
  HostSectionContribution,
  HostContextMenuItemContribution,
} from "./host-data.js";
export type {
  PaletteEntryContribution,
  PaletteRunContext,
  PaletteItem,
  PaletteGroupContribution,
  KeybindingActionEditorProps,
  KeybindingRunContext,
  KeybindingActionContribution,
  KeybindingDefaultContribution,
} from "./palette-and-keys.js";
export type {
  DashboardCardProps,
  DashboardCardContribution,
  ExtensionContribution,
  SettingsComponentProps,
  CompanionDefaults,
  CompanionInfo,
  CompanionLayout,
  CompanionProps,
  CompanionOptions,
  ActionHandler,
  ActionSlotDefinition,
  SlotContribution,
} from "./views.js";
export type {
  OnboardingMode,
  OnboardingSection,
  OnboardingStepProps,
  OnboardingStepContribution,
  SshAuthEditorContribution,
  LoginMethodUIProps,
  LoginMethodContribution,
  MFAPromptMode,
  SecondFactorUIProps,
  SecondFactorContribution,
  SerialApi,
} from "./sign-in.js";
export type {
  PluginApiClient,
  PluginWsTarget,
  DesktopApi,
  DocsApi,
  FrameInfo,
  TermixApp,
  FrontendActivate,
  FrontendModule,
} from "./app.js";
export { __setPluginHost } from "./bridge.js";
export type {
  TranslateFn,
  CurrentUser,
  ToastApi,
  SettingsScope,
  SettingsState,
  SshAuthTypeInfo,
  PluginHostBridge,
  KeyCombo,
  KeybindingActionType,
  KeybindingAction,
  PluginCoreApi,
  ActivityTargetInfo,
  HostStatusInfo,
} from "./bridge.js";
export {
  usePluginId,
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
  usePluginPanelView,
  useTabs,
  useSlotContributions,
  useHostActions,
  useCompanions,
  useActivityTypes,
  activityTarget,
  useExtensions,
  getExtension,
  usePluginComponent,
  invokeAction,
} from "./hooks.js";
export { useConnectionRetry } from "./connection-retry.js";
