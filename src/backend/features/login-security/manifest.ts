import type { PluginManifest } from "../../plugins/manifest.js";

/**
 * Same id, setting keys and URLs the Login Security plugin had. Its session
 * length and "also for single sign-on" settings are core settings now, see
 * upgrade.ts.
 */
export const manifest: PluginManifest = {
  id: "login-security",
  name: "Login Security",
  version: "1.2.0",
  description:
    "Sign people out when idle, turn off remember me and require two-step login.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/login-security",
  video: "https://www.youtube.com/watch?v=Vjmm9lucls4",
  category: "Access & Security",
  icon: "ShieldCheck",
  features: [
    "Sign out after a set time without activity, in the browser and on the server",
    "Turn off remember me and remembered devices",
    "Require two-step login at every login or on a new device",
    "Ask for the second factor before connecting to a host, for every host or only marked ones",
    "Get an alert when someone signs in to your account from a new device",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "auth:policy",
    "hosts:connect-policy",
    "network:serve",
    "kv:own",
    "notify:send",
    "events:core",
  ],
  sandbox: {
    events: ["internal.event"],
  },
  contributes: {
    settings: {
      admin: [
        {
          key: "rememberDevice",
          type: "boolean",
          labelKey: "settings.admin.rememberDevice.label",
          descriptionKey: "settings.admin.rememberDevice.description",
          default: true,
        },
        {
          key: "limitRemembered",
          type: "boolean",
          labelKey: "settings.admin.limitRemembered.label",
          descriptionKey: "settings.admin.limitRemembered.description",
          default: false,
          requires: "rememberDevice",
        },
        {
          key: "idleTimeoutMinutes",
          type: "number",
          labelKey: "settings.admin.idleTimeoutMinutes.label",
          descriptionKey: "settings.admin.idleTimeoutMinutes.description",
          default: 0,
          min: 0,
          max: 1440,
        },
        {
          key: "newDeviceNotice",
          type: "boolean",
          labelKey: "settings.admin.newDeviceNotice.label",
          descriptionKey: "settings.admin.newDeviceNotice.description",
          default: false,
        },
        {
          key: "secondFactor",
          type: "select",
          labelKey: "settings.admin.secondFactor.label",
          descriptionKey: "settings.admin.secondFactor.description",
          default: "off",
          options: [
            { value: "off", labelKey: "settings.admin.secondFactor.off" },
            {
              value: "new-device",
              labelKey: "settings.admin.secondFactor.newDevice",
            },
            {
              value: "always",
              labelKey: "settings.admin.secondFactor.always",
            },
          ],
        },
        {
          key: "connectFactor",
          type: "select",
          labelKey: "settings.admin.connectFactor.label",
          descriptionKey: "settings.admin.connectFactor.description",
          default: "off",
          options: [
            { value: "off", labelKey: "settings.admin.connectFactor.off" },
            {
              value: "marked",
              labelKey: "settings.admin.connectFactor.marked",
            },
            { value: "all", labelKey: "settings.admin.connectFactor.all" },
          ],
        },
        {
          key: "connectFactorMinutes",
          type: "number",
          labelKey: "settings.admin.connectFactorMinutes.label",
          descriptionKey: "settings.admin.connectFactorMinutes.description",
          default: 60,
          min: 1,
          max: 1440,
        },
      ],
      host: {
        editorGroup: "ssh",
        editorOrder: 96,
        fields: [
          {
            key: "requireConnectFactor",
            type: "boolean",
            labelKey: "settings.host.requireConnectFactor.label",
            descriptionKey: "settings.host.requireConnectFactor.description",
            default: false,
            // Drawn in the host editor's advanced sign in settings.
            hidden: true,
          },
        ],
      },
      user: [
        {
          key: "newDeviceNotice",
          type: "boolean",
          labelKey: "settings.user.newDeviceNotice.label",
          descriptionKey: "settings.user.newDeviceNotice.description",
          default: true,
          // Drawn in the account settings while the notice is on.
          hidden: true,
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
