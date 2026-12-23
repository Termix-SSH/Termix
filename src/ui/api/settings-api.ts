import { authApi, handleApiError } from "@/main-axios";

// LOG LEVEL SETTINGS
// ============================================================================

export async function getLogLevel(): Promise<{ level: string }> {
  try {
    const response = await authApi.get("/users/log-level");
    return response.data;
  } catch (error) {
    handleApiError(error, "fetch log level");
  }
}

export async function updateLogLevel(level: string): Promise<void> {
  try {
    await authApi.patch("/users/log-level", { level });
  } catch (error) {
    handleApiError(error, "update log level");
  }
}

// ============================================================================
// SESSION TIMEOUT SETTINGS
// ============================================================================

export async function getSessionTimeout(): Promise<{ timeoutHours: number }> {
  try {
    const response = await authApi.get("/users/session-timeout");
    return response.data;
  } catch (error) {
    handleApiError(error, "fetch session timeout");
  }
}

export async function updateSessionTimeout(
  timeoutHours: number,
): Promise<void> {
  try {
    await authApi.patch("/users/session-timeout", { timeoutHours });
  } catch (error) {
    handleApiError(error, "update session timeout");
  }
}

export interface HttpsSettings {
  forceHttps: boolean;
  tlsEnabled: boolean;
}

export async function getHttpsSettings(): Promise<HttpsSettings> {
  try {
    const response = await authApi.get("/users/https-settings");
    return response.data;
  } catch (error) {
    handleApiError(error, "fetch HTTPS settings");
  }
}

export async function updateHttpsSettings(
  forceHttps: boolean,
): Promise<HttpsSettings> {
  try {
    const response = await authApi.patch("/users/https-settings", {
      forceHttps,
    });
    return response.data;
  } catch (error) {
    handleApiError(error, "update HTTPS settings");
  }
}

export interface AllowedAddresses {
  scope: "all" | "admins";
  addresses: string[];
}

export interface AllowedAddressesState extends AllowedAddresses {
  yourAddress: string;
  /** ALLOWED_ADDRESSES_OFF is set, or this is the desktop app. */
  turnedOff: boolean;
  trustedProxiesSet: boolean;
}

export async function getAllowedAddresses(): Promise<AllowedAddressesState> {
  try {
    return (await authApi.get("/users/allowed-addresses")).data;
  } catch (error) {
    handleApiError(error, "fetch the allowed addresses");
  }
}

/** Answers 409 when your own address is not on the list, unless forced. */
export async function updateAllowedAddresses(
  next: AllowedAddresses,
  force = false,
): Promise<AllowedAddresses> {
  try {
    return (await authApi.put("/users/allowed-addresses", { ...next, force }))
      .data;
  } catch (error) {
    handleApiError(error, "save the allowed addresses");
  }
}

// ============================================================================
// BRANDING SETTINGS
// ============================================================================

export interface BrandingSettings {
  appName: string;
  tagline: string;
  /** PNG data URL, or null when no custom logo is configured. */
  logo: string | null;
}

/** Public endpoint -- no auth required, so the login screen can read it. */
export async function getBranding(): Promise<BrandingSettings> {
  try {
    const response = await authApi.get("/users/branding");
    return response.data;
  } catch (error) {
    handleApiError(error, "fetch branding settings");
  }
}
