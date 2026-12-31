/**
 * Manifest validation, re-exported from the SDK.
 *
 * The contract lives in @termix-ssh/plugin-sdk/manifest so the server, the
 * authoring script and plugin authors all read the same rules. This file used
 * to carry its own copy of the enums and validators, which meant three places
 * had to be edited together and quietly drifted when they were not.
 */

export {
  validateManifest,
  parseManifest,
  SUPPORTED_PLUGIN_API_VERSION,
  isTermixCompatible,
  SYSTEM_ROLE_NAMES,
  RESERVED_PERMISSION_PREFIXES,
  qualifyPermission,
  youtubeVideoId,
  pluginFeatures,
  pluginDocsUrl,
  pluginEnvVars,
  validateThemeCss,
} from "@termix-ssh/plugin-sdk/manifest";

export type {
  PluginManifest,
  PluginEnvVar,
  PluginPermissionContribution,
  PluginServiceRequire,
  PluginSecretRequire,
} from "@termix-ssh/plugin-sdk/manifest";
