import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { ListBadge } from "@/components/list";
import { useConfirm } from "@/components/surface/surface-scope";
import { usePluginApi, useTranslation } from "@/app-api";
import { ldapApi } from "../ldap/ldap-api";
import { createSsoApi, type SsoLink } from "./sso-api";

function errorCode(error: unknown): string | undefined {
  return (error as { response?: { data?: { code?: string } } })?.response?.data
    ?.code;
}

/**
 * Link or unlink the user's single sign-on accounts, and see the LDAP
 * directories they sign in with. Those are linked by signing in with them.
 */
export function LinkedAccounts() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const pluginApi = usePluginApi();
  const api = useMemo(() => createSsoApi(pluginApi), [pluginApi]);
  const [links, setLinks] = useState<SsoLink[]>([]);
  const [directories, setDirectories] = useState<
    { id: string; label: string }[]
  >([]);
  const [allowed, setAllowed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await api.links();
    setLinks(data.providers);
    setAllowed(data.allowed);
    // A link finished in its own tab reports back here once.
    if (data.result === "linked") toast.success(t("links.linked"));
    else if (data.result === "identity_in_use") toast.error(t("links.inUse"));
    else if (data.result === "provider_linked") {
      toast.error(t("links.already"));
    } else if (data.result) toast.error(t("links.failed"));
  }

  useEffect(() => {
    ldapApi.links().then(setDirectories, () => {});
    load().catch(() => {});
    // Coming back from the provider's tab refreshes the list.
    const onFocus = () => void load().catch(() => {});
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load is new each render, api covers it
  }, [api]);

  async function link(provider: string) {
    setBusy(true);
    try {
      // The provider opens in its own tab, where the browser has the login.
      window.open(await api.startLink(provider), "_blank");
    } catch {
      toast.error(t("links.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function unlink(entry: SsoLink) {
    const ok = await confirm({
      title: t("links.unlinkTitle", { name: entry.label }),
      description: t("links.unlinkBody", { name: entry.label }),
      confirmLabel: t("links.unlink"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.unlink(entry.id);
      await load();
    } catch (error) {
      toast.error(
        t(
          errorCode(error) === "last_login"
            ? "links.lastLogin"
            : "links.failed",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  if (links.length === 0 && directories.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {links.length > 0 && (
        <p className="text-small text-fg-dim">
          {t(allowed ? "links.description" : "links.turnedOff")}
        </p>
      )}
      {links.map((entry) => (
        <div key={entry.id} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-small">
            {entry.label}
          </span>
          {entry.linked && <ListBadge>{t("links.linkedBadge")}</ListBadge>}
          {entry.linked ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void unlink(entry)}
            >
              {t("links.unlink")}
            </Button>
          ) : (
            allowed && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void link(entry.id)}
              >
                {t("links.link")}
              </Button>
            )
          )}
        </div>
      ))}
      {directories.map((entry) => (
        <div key={`ldap-${entry.id}`} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-small">
            {entry.label}
          </span>
          <ListBadge>{t("links.linkedBadge")}</ListBadge>
        </div>
      ))}
    </div>
  );
}
