import { type Host } from "@/types/ui-types";
import { type SSHHostData } from "@/types";
import {
  listHostProtocols,
  type HostProtocols,
} from "@/registry/host-protocols";
import type { LinkedHostDraft } from "@/hosts/link/link-draft";
import type { HostEditorForm } from "./host-form-sections";

export type { HostEditorForm, HostProtocols };
export {
  filledCustomFields,
  formFromHost as createHostEditorForm,
  payloadFromForm as buildHostEditorPayload,
} from "./host-form-sections";

export type HostAuthType = Host["authType"];

/**
 * Whether the Connection Origin control is meaningful for a host.
 *
 * Every protocol Termix can dial from either backend belongs here, plugin
 * protocols included; before that the control was
 * gated on SSH alone, so a host enabling only remote desktop could never
 * reach the setting.
 */
export function connectionOriginAppliesTo(protocols: HostProtocols): boolean {
  return Object.values(protocols).some(Boolean);
}

/** The protocol a draft signs in with, when it is not SSH. */
function draftProtocol(draft: LinkedHostDraft | undefined) {
  if (!draft?.protocol || draft.protocol === "ssh") return undefined;
  return listHostProtocols().find((item) => item.id === draft.protocol);
}

/** The connection types a new host starts with. */
export function draftProtocolFlags(
  draft: LinkedHostDraft | undefined,
  flags: HostProtocols,
): HostProtocols {
  const protocol = draftProtocol(draft);
  if (!protocol) return flags;
  return { ...flags, enableSsh: false, [protocol.settingKey]: true };
}

/** Overlays a draft from a plugin or a link on a new host's form. */
export function applyHostDraft(
  form: HostEditorForm,
  draft: LinkedHostDraft | undefined,
): HostEditorForm {
  if (!draft) return form;
  const filled: HostEditorForm = {
    ...form,
    ...(draft.folder !== undefined ? { folder: draft.folder } : {}),
    ...(draft.name !== undefined ? { name: draft.name } : {}),
    ...(draft.ip !== undefined ? { ip: draft.ip } : {}),
    ...(draft.tags !== undefined ? { tags: draft.tags } : {}),
  };
  const protocol = draftProtocol(draft);
  if (protocol) {
    // The port and user belong to that protocol's sign in, not to SSH.
    return {
      ...filled,
      pluginSettings: {
        ...filled.pluginSettings,
        [protocol.pluginId]: {
          ...filled.pluginSettings[protocol.pluginId],
          [protocol.settingKey]: true,
          ...(protocol.portKey && draft.port !== undefined
            ? { [protocol.portKey]: draft.port }
            : {}),
          ...draft.protocolSettings,
        },
      },
      protocolAuth: {
        ...filled.protocolAuth,
        [protocol.id]: {
          authType: "direct",
          credentialId: "",
          username: draft.username ?? "",
          password: "",
          fields: { ...draft.loginFields },
        },
      },
    };
  }
  // A port for a protocol this server does not have says nothing about SSH.
  if (draft.protocol && draft.protocol !== "ssh") return filled;
  return {
    ...filled,
    ...(draft.port !== undefined ? { sshPort: draft.port } : {}),
    ...(draft.username !== undefined ? { username: draft.username } : {}),
    ...(draft.authType !== undefined
      ? { authType: draft.authType as HostAuthType }
      : {}),
  };
}

export function omitOwnerSshAuthFromSharedEdit(
  payload: SSHHostData,
): SSHHostData {
  const {
    authType: _authType,
    password: _password,
    key: _key,
    keyPassword: _keyPassword,
    keyType: _keyType,
    sudoPassword: _sudoPassword,
    credentialId: _credentialId,
    overrideCredentialUsername: _overrideCredentialUsername,
    shareSshAuth: _shareSshAuth,
    ...editableFields
  } = payload;

  const sshOptions = editableFields.sshOptions
    ? { ...editableFields.sshOptions }
    : undefined;
  if (sshOptions) delete sshOptions.agentSocketPath;

  return {
    ...editableFields,
    sshOptions,
  } as SSHHostData;
}
