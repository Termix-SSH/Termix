import {
  authApi,
  handleApiError,
  markUserAuthenticated,
  TRUST_TOKEN_KEY,
} from "@/api/client";
import type { AuthResponse } from "@/api/types";

/** A field the login screen draws for a plugin's method or factor. */
export interface LoginField {
  name: string;
  type: "text" | "password" | "code";
  labelKey: string;
  autocomplete?: string;
}

export type SecondFactorPrompt =
  | { kind: "code"; field?: string; labelKey?: string; length?: number }
  | { kind: "fields"; fields: LoginField[] }
  | { kind: "webauthn" };

export interface PublicLoginMethod {
  id: string;
  pluginId: string;
  kind: "redirect" | "form" | "webauthn";
  labelKey: string;
  icon?: string;
  fields?: LoginField[];
  placement?: "inline";
  instances: Array<{
    id: string;
    label: string;
    autoStart?: boolean;
    views?: Array<"password" | "external">;
  }>;
}

export interface SecondFactorRef {
  id: string;
  pluginId: string;
  labelKey: string;
  prompt?: SecondFactorPrompt;
}

/** Options for the browser's WebAuthn prompt, from a plugin's backend. */
export interface WebAuthnStart {
  publicKey: Record<string, unknown>;
  context?: Record<string, unknown>;
}

export type LoginResponse = AuthResponse & {
  requires_second_factor?: boolean;
  second_factors?: SecondFactorRef[];
  userId?: string;
};

function remember(
  data: LoginResponse & { trustToken?: string },
): LoginResponse {
  if (data?.token) localStorage.setItem("jwt", data.token);
  if (data?.trustToken) localStorage.setItem(TRUST_TOKEN_KEY, data.trustToken);
  if (data?.success && !data.requires_totp) markUserAuthenticated();
  return data;
}

/** What /users/auth/methods says to a signed out browser. */
interface PublicMethods {
  methods?: PublicLoginMethod[];
  secondFactors?: SecondFactorRef[];
  restoring?: RestoringLogin[];
  rememberDevice?: boolean;
}

let methodsRequest: Promise<PublicMethods> | null = null;

/** The login page asks for its parts at the same time, in one request. */
function publicMethods(): Promise<PublicMethods> {
  methodsRequest ??= authApi
    .get("/users/auth/methods")
    .then(
      (response) => (response.data ?? {}) as PublicMethods,
      () => ({}),
    )
    .finally(() => {
      methodsRequest = null;
    });
  return methodsRequest;
}

const listOf = <T>(value: T[] | undefined): T[] =>
  Array.isArray(value) ? value : [];

/** Enabled login methods for the login screen. Public. */
export async function getLoginMethods(): Promise<PublicLoginMethod[]> {
  return listOf((await publicMethods()).methods);
}

/** Every second factor with how to ask for it. Public. */
export async function getPublicSecondFactors(): Promise<SecondFactorRef[]> {
  return listOf((await publicMethods()).secondFactors);
}

/** A passkey method's options for the browser prompt. Public. */
export async function getWebAuthnLoginOptions(
  methodId: string,
  instanceId?: string,
  username?: string,
): Promise<WebAuthnStart> {
  try {
    const response = await authApi.post(
      `/users/auth/${encodeURIComponent(methodId)}/options`,
      { instanceId, ...(username ? { username } : {}) },
    );
    return response.data as WebAuthnStart;
  } catch (error) {
    throw handleApiError(error, "start passkey login");
  }
}

/** Starts a WebAuthn step one of a plugin's screens asked for. */
export async function startPluginCeremony(
  pluginId: string,
  ceremonyId: string,
  extra: Record<string, unknown>,
): Promise<{
  ticket: string;
  type: "create" | "get";
  publicKey: Record<string, unknown>;
}> {
  const response = await authApi.post(
    `/plugins/${encodeURIComponent(pluginId)}/passkey-steps/${encodeURIComponent(ceremonyId)}/options`,
    { extra },
  );
  return response.data;
}

/** Finishes it; the answer is whatever the plugin's backend returned. */
export async function finishPluginCeremony(
  pluginId: string,
  ceremonyId: string,
  ticket: string,
  response: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const result = await authApi.post(
    `/plugins/${encodeURIComponent(pluginId)}/passkey-steps/${encodeURIComponent(ceremonyId)}/finish`,
    { ticket, response },
  );
  return (result.data ?? {}) as Record<string, unknown>;
}

/** A login plugin still coming back after an update. */
export interface RestoringLogin {
  name: string;
  failed: boolean;
}

/** Login plugins still coming back after an update. Public. */
export async function getRestoringLogins(): Promise<RestoringLogin[]> {
  return listOf((await publicMethods()).restoring);
}

/** False when the login policy turned remember me off. Public. */
export async function getRememberDeviceAllowed(): Promise<boolean> {
  return (await publicMethods()).rememberDevice !== false;
}

export async function submitLoginMethod(
  methodId: string,
  body: Record<string, unknown>,
  instanceId?: string,
): Promise<LoginResponse> {
  try {
    const response = await authApi.post(
      `/users/auth/${encodeURIComponent(methodId)}/verify`,
      { ...body, instanceId },
    );
    return remember(response.data);
  } catch (error) {
    throw handleApiError(error, "login");
  }
}

export async function startLoginRedirect(
  methodId: string,
  params: {
    instanceId?: string;
    rememberMe?: boolean;
    desktopCallbackPort?: number;
    desktopCallbackState?: string;
    /** The mobile app's address, so the login goes straight back to it. */
    appCallbackUrl?: string;
  },
): Promise<string> {
  try {
    const response = await authApi.get(
      `/users/auth/${encodeURIComponent(methodId)}/start`,
      {
        params: {
          instance: params.instanceId,
          rememberMe: params.rememberMe,
          desktopCallbackPort: params.desktopCallbackPort,
          desktopCallbackState: params.desktopCallbackState,
          appCallbackUrl: params.appCallbackUrl,
        },
      },
    );
    return response.data?.redirectUrl as string;
  } catch (error) {
    throw handleApiError(error, "start login");
  }
}

/**
 * Answers a second factor. With no temp token the server reads the pending
 * login cookie a redirect method left.
 */
export async function verifySecondFactor(
  factorId: string,
  body: Record<string, unknown>,
): Promise<LoginResponse> {
  try {
    const response = await authApi.post(
      `/users/auth/second-factor/${encodeURIComponent(factorId)}/verify`,
      body,
    );
    return remember(response.data);
  } catch (error) {
    throw handleApiError(error, "verify second factor");
  }
}

export async function challengeSecondFactor(
  factorId: string,
  tempToken?: string,
): Promise<unknown> {
  const response = await authApi.post(
    `/users/auth/second-factor/${encodeURIComponent(factorId)}/challenge`,
    { temp_token: tempToken },
  );
  return response.data?.challenge ?? null;
}

/** Which server a second factor is proven to: this one unless given. */
type StepUpApi = Pick<typeof authApi, "get" | "post">;

/** The second factors the signed in user can prove. */
export async function listStepUpFactors(
  api: StepUpApi = authApi,
): Promise<SecondFactorRef[]> {
  try {
    const response = await api.get("/users/auth/step-up/factors");
    return response.data?.factors ?? [];
  } catch (error) {
    throw handleApiError(error, "list second factors");
  }
}

export async function challengeStepUp(
  factorId: string,
  api: StepUpApi = authApi,
): Promise<unknown> {
  const response = await api.post(
    `/users/auth/step-up/${encodeURIComponent(factorId)}/challenge`,
    {},
  );
  return response.data?.challenge ?? null;
}

/** Throws when the answer is wrong. */
export async function verifyStepUp(
  factorId: string,
  body: Record<string, unknown>,
  api: StepUpApi = authApi,
): Promise<void> {
  try {
    await api.post(
      `/users/auth/step-up/${encodeURIComponent(factorId)}/verify`,
      body,
    );
  } catch (error) {
    throw handleApiError(error, "verify second factor");
  }
}

export interface UserSecondFactorSummary {
  pluginId: string;
  factorId: string;
  labelKey: string | null;
  available: boolean;
}

export async function getUserSecondFactors(
  userId: string,
): Promise<UserSecondFactorSummary[]> {
  try {
    const response = await authApi.get(
      `/users/admin/${encodeURIComponent(userId)}/second-factors`,
    );
    return response.data?.factors ?? [];
  } catch (error) {
    handleApiError(error, "list second factors");
  }
}

export async function resetUserSecondFactors(userId: string): Promise<void> {
  try {
    await authApi.delete(
      `/users/admin/${encodeURIComponent(userId)}/second-factors`,
    );
  } catch (error) {
    throw handleApiError(error, "reset second factors");
  }
}

export interface SshAuthProviderSummary {
  type: string;
  labelKey: string;
  descriptionKey?: string;
  pluginId: string;
  fields: Array<Record<string, unknown>>;
  credentialType: boolean;
  /** An old name for another type. */
  aliasOf?: string;
  needsUserInteraction: boolean;
  supportsBackground: boolean;
  /** Offered in Quick Connect, for a host that is never saved. */
  quickConnect?: boolean;
  available: boolean;
  missingPlugin?: { id: string; name: string };
}

export async function getSshAuthProviders(): Promise<SshAuthProviderSummary[]> {
  try {
    const response = await authApi.get("/ssh-auth/providers");
    return Array.isArray(response.data?.providers)
      ? response.data.providers
      : [];
  } catch {
    return [];
  }
}
