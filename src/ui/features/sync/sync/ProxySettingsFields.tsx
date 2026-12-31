import { useTranslation } from "@/app-api";
import { useRef, useState } from "react";
import { KeyIcon, TrashIcon } from "@/components/icons";
import { toast } from "sonner";
import { Button, IconButton, AddButton } from "@/components/button";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Switch } from "@/components/switch";
import type { SyncBasicAuth, SyncClientCert, SyncProxyHeader } from "./api";
import { proxySignInBridge, withProxyCookie } from "./proxy-sign-in";

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

interface ProxySettingsFieldsProps {
  customHeaders: SyncProxyHeader[];
  basicAuth: SyncBasicAuth | null;
  clientCert: SyncClientCert | null;
  onChange: (next: {
    customHeaders?: SyncProxyHeader[];
    basicAuth?: SyncBasicAuth | null;
    clientCert?: SyncClientCert | null;
  }) => void;
  /** The server, for signing in to a login proxy in front of it. */
  serverUrl?: string;
  /** Told the new headers after a proxy sign in. */
  onProxySignedIn?: (customHeaders: SyncProxyHeader[]) => void;
}

/**
 * Signs in to the login proxy in the desktop app and puts its cookie in the
 * headers. Resolves with the new headers, or null when nothing changed.
 */
async function signInToProxy(
  serverUrl: string,
  headers: SyncProxyHeader[],
  t: (key: string) => string,
): Promise<SyncProxyHeader[] | null> {
  const signIn = proxySignInBridge();
  if (!signIn || !serverUrl.trim()) return null;
  const result = await signIn(serverUrl.trim(), t("sync.proxy.signInTitle"));
  if (result.cancelled) return null;
  if (result.error || result.cookie === undefined) {
    toast.error(result.error ?? t("sync.proxy.signInFailed"));
    return null;
  }
  if (!result.cookie) {
    toast.info(t("sync.proxy.signInNoCookie"));
    return null;
  }
  toast.success(t("sync.proxy.signedIn"));
  return withProxyCookie(headers, result.cookie);
}

/**
 * What a reverse proxy in front of the server wants: extra headers (a
 * Cloudflare Access service token, a gateway key), basic auth and a client
 * certificate for mutual TLS.
 */
export function ProxySettingsFields({
  customHeaders,
  basicAuth,
  clientCert,
  onChange,
  serverUrl,
  onProxySignedIn,
}: ProxySettingsFieldsProps) {
  const { t } = useTranslation();
  const [signingIn, setSigningIn] = useState(false);
  const certInput = useRef<HTMLInputElement>(null);
  const canSignIn = !!serverUrl?.trim() && !!proxySignInBridge();

  const setHeader = (index: number, patch: Partial<SyncProxyHeader>) => {
    onChange({
      customHeaders: customHeaders.map((header, i) =>
        i === index ? { ...header, ...patch } : header,
      ),
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          <span className="text-normal text-fg">
            {t("sync.proxy.headersTitle")}
          </span>
          <span className="text-small text-fg-dim">
            {t("sync.proxy.headersHint")}
          </span>
        </div>
        {canSignIn && (
          <Button
            disabled={signingIn}
            title={t("sync.proxy.signInHint")}
            className="self-start"
            onClick={async () => {
              setSigningIn(true);
              try {
                const next = await signInToProxy(serverUrl!, customHeaders, t);
                if (next) {
                  onChange({ customHeaders: next });
                  onProxySignedIn?.(next);
                }
              } finally {
                setSigningIn(false);
              }
            }}
          >
            <KeyIcon />
            {t("sync.proxy.signIn")}
          </Button>
        )}
        {customHeaders.map((header, index) => (
          <div key={index} className="flex items-center gap-2">
            <Input
              aria-label={t("sync.proxy.headerName")}
              placeholder={t("sync.proxy.headerName")}
              value={header.name}
              onChange={(event) =>
                setHeader(index, { name: event.target.value })
              }
            />
            <PasswordInput
              aria-label={t("sync.proxy.headerValue")}
              placeholder={
                header.set
                  ? t("sync.proxy.savedValue")
                  : t("sync.proxy.headerValue")
              }
              value={header.value}
              onChange={(event) =>
                setHeader(index, { value: event.target.value })
              }
            />
            <IconButton
              label={t("sync.proxy.removeHeader")}
              onClick={() =>
                onChange({
                  customHeaders: customHeaders.filter((_, i) => i !== index),
                })
              }
            >
              <TrashIcon />
            </IconButton>
          </div>
        ))}
        <AddButton
          className="self-start"
          onClick={() =>
            onChange({
              customHeaders: [...customHeaders, { name: "", value: "" }],
            })
          }
          label={t("sync.proxy.addHeader")}
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-normal text-fg">
              {t("sync.proxy.basicAuthTitle")}
            </span>
            <span className="text-small text-fg-dim">
              {t("sync.proxy.basicAuthHint")}
            </span>
          </div>
          <Switch
            aria-label={t("sync.proxy.basicAuthTitle")}
            checked={!!basicAuth}
            onCheckedChange={(checked) =>
              onChange({
                basicAuth: checked ? { username: "", password: "" } : null,
              })
            }
          />
        </div>
        {basicAuth && (
          <div className="flex items-center gap-2">
            <Input
              aria-label={t("sync.proxy.username")}
              placeholder={t("sync.proxy.username")}
              value={basicAuth.username}
              onChange={(event) =>
                onChange({
                  basicAuth: { ...basicAuth, username: event.target.value },
                })
              }
            />
            <PasswordInput
              aria-label={t("sync.proxy.password")}
              placeholder={
                basicAuth.set
                  ? t("sync.proxy.savedValue")
                  : t("sync.proxy.password")
              }
              value={basicAuth.password}
              onChange={(event) =>
                onChange({
                  basicAuth: { ...basicAuth, password: event.target.value },
                })
              }
            />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-normal text-fg">
              {t("sync.proxy.clientCertTitle")}
            </span>
            <span className="text-small text-fg-dim">
              {t("sync.proxy.clientCertHint")}
            </span>
          </div>
          <Switch
            aria-label={t("sync.proxy.clientCertTitle")}
            checked={!!clientCert}
            onCheckedChange={(checked) =>
              onChange({
                clientCert: checked
                  ? { pfx: "", passphrase: "", name: null }
                  : null,
              })
            }
          />
        </div>
        {clientCert && (
          <div className="flex items-center gap-2">
            <Button
              className="shrink-0"
              onClick={() => certInput.current?.click()}
            >
              {t("sync.proxy.chooseCert")}
            </Button>
            <input
              ref={certInput}
              type="file"
              accept=".pfx,.p12"
              className="hidden"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                const pfx = await readFileAsBase64(file).catch(() => "");
                if (!pfx) {
                  toast.error(t("sync.proxy.certUnreadable"));
                  return;
                }
                onChange({
                  clientCert: {
                    ...clientCert,
                    pfx,
                    name: file.name,
                    set: false,
                  },
                });
              }}
            />
            <span className="min-w-0 flex-1 truncate text-small text-fg-dim">
              {clientCert.name ?? t("sync.proxy.noCert")}
            </span>
            <PasswordInput
              aria-label={t("sync.proxy.certPassphrase")}
              className="max-w-form-label"
              placeholder={t("sync.proxy.certPassphrase")}
              value={clientCert.passphrase}
              onChange={(event) =>
                onChange({
                  clientCert: { ...clientCert, passphrase: event.target.value },
                })
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}
