import { createPluginApi } from "@/lib/plugin-transport";
import type { TlsStatus } from "@/api/tls-api";

const ID = "acme-ssl";

export interface CertificateFailure {
  /** Has text under features.acme-ssl.failure. */
  code: string;
  retryAt?: string | null;
}

export interface CertificateStatus {
  tls: TlsStatus;
  running: boolean;
  autoRenew: boolean;
  /** Set up with the DNS plugin, which is gone. */
  needsNewCheck: boolean;
  /** How the last request went, null when it worked. */
  failure: (CertificateFailure & { detail: string | null }) | null;
  /** When the certificate is due for a new one. */
  renewsAt: string | null;
}

export async function getCertificateStatus(): Promise<CertificateStatus> {
  return (await createPluginApi(ID).get("/status")).data;
}

/** Starts a request with the saved settings. Null when it is on its way. */
export async function requestCertificate(): Promise<CertificateFailure | null> {
  try {
    await createPluginApi(ID).post("/request");
    return null;
  } catch (error) {
    const data = (
      error as { response?: { data?: Partial<CertificateFailure> } }
    ).response?.data;
    if (data?.code) return { code: data.code, retryAt: data.retryAt };
    throw error;
  }
}
