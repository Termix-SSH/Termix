import { runVisibleInterval } from "@/lib/visible-interval";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  usePluginApi,
  useTranslation,
  type DashboardCardProps,
} from "@/app-api";
import { Button, AddButton } from "@/components/button";
import { Card } from "@/components/card";
import { Input } from "@/components/input";
import { StatusDot } from "@/components/status";
import { LinkIcon, TrashIcon } from "@/components/icons";
import { useConfirm } from "@/components/surface/surface-hooks.js";
import { createPluginApi } from "@/api/plugin-transport";
import type { ServiceLinkRecord } from "./types.js";
import {
  isValidServiceLinkUrl,
  normalizeServiceLinkUrl,
} from "@/types/service-link-url";

type Check = "up" | "down" | "unknown";

const CHECK_EVERY = 60_000;
// Checks run a few at a time so many links never fill the browser's connections.
const CHECKS_AT_ONCE = 3;

const icons = new Map<string, Promise<string | null>>();

/** The site's icon through the server, kept for the session. */
function siteIcon(url: string): Promise<string | null> {
  let domain: string;
  try {
    domain = new URL(url).hostname;
  } catch {
    return Promise.resolve(null);
  }
  let icon = icons.get(domain);
  if (!icon) {
    icon = createPluginApi("homepage")
      .get<Blob>("/favicon", { params: { url }, responseType: "blob" })
      .then((res) => URL.createObjectURL(res.data))
      .catch(() => null);
    icons.set(domain, icon);
  }
  return icon;
}

function SiteIcon({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void siteIcon(url).then((value) => {
      if (live) setSrc(value);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return src ? (
    <img src={src} alt="" className="size-icon shrink-0" />
  ) : (
    <LinkIcon className="size-icon shrink-0 text-fg-dim" />
  );
}

/** Checks each link now and then, only while the card can be seen. */
function useLinkChecks(links: ServiceLinkRecord[], isVisible: boolean) {
  const api = usePluginApi();
  const [checks, setChecks] = useState<Record<number, Check>>({});
  const key = links.map((link) => `${link.id}:${link.url}`).join(",");
  const linksRef = useRef(links);
  linksRef.current = links;
  useEffect(() => {
    if (!isVisible) return;
    let stop = false;
    const run = async () => {
      if (document.visibilityState === "hidden") return;
      const queue = [...linksRef.current];
      const worker = async () => {
        for (let link = queue.shift(); link && !stop; link = queue.shift()) {
          const check: Check = await api
            .get<{ ok: boolean }>("/ping", {
              params: { url: link.url, ttl: 60 },
            })
            .then((res) => (res.data.ok ? "up" : "down"))
            .catch(() => "unknown");
          if (!stop) setChecks((prev) => ({ ...prev, [link.id]: check }));
        }
      };
      await Promise.all(Array.from({ length: CHECKS_AT_ONCE }, worker));
    };
    void run();
    const stopPolling = runVisibleInterval(() => void run(), CHECK_EVERY);
    return () => {
      stop = true;
      stopPolling();
    };
    // key stands in for the links, whose identity changes on each load
  }, [api, key, isVisible]);
  return checks;
}

/** The person's links, and why they could not be read. */
function useServiceLinks(isVisible: boolean) {
  const api = usePluginApi();
  const [links, setLinks] = useState<ServiceLinkRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isVisible) return;
    let current = true;
    api
      .get<ServiceLinkRecord[]>("/service-links")
      .then((res) => {
        if (!current) return;
        setLinks(res.data);
        setFailed(false);
      })
      .catch(() => {
        if (current) setFailed(true);
      })
      .finally(() => {
        if (current) setLoaded(true);
      });
    return () => {
      current = false;
    };
  }, [api, isVisible, attempt]);

  const retry = () => setAttempt((n) => n + 1);
  return { links, setLinks, loaded, failed, retry };
}

export function ServiceLinksCard({ isVisible }: DashboardCardProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const api = usePluginApi();
  const { links, setLinks, loaded, failed, retry } = useServiceLinks(isVisible);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const checks = useLinkChecks(links, isVisible);

  const handleAdd = async () => {
    const normalized = normalizeServiceLinkUrl(url);
    if (!isValidServiceLinkUrl(normalized)) {
      setError(t("dashboardTab.serviceLinksInvalidUrl"));
      return;
    }
    setError("");
    setSaving(true);
    try {
      const res = await api.post<ServiceLinkRecord>("/service-links", {
        label: label.trim(),
        url: normalized,
      });
      setLinks((prev) => [...prev, res.data]);
      setLabel("");
      setUrl("");
      setAdding(false);
    } catch {
      setError(t("dashboardTab.serviceLinksAddFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (link: ServiceLinkRecord) => {
    const ok = await confirm({
      title: t("dashboardTab.serviceLinksDeleteConfirm", { name: link.label }),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    try {
      await api.delete(`/service-links/${link.id}`);
    } catch {
      toast.error(t("dashboardTab.serviceLinksDeleteFailed"));
      return;
    }
    setLinks((prev) => prev.filter((entry) => entry.id !== link.id));
  };

  return (
    <Card
      flush
      loading={!loaded}
      className="min-h-0 flex-1"
      actions={
        adding || !loaded ? undefined : (
          <AddButton
            compact
            onClick={() => setAdding(true)}
            label={t("dashboardTab.serviceLinksAddLink")}
          />
        )
      }
      footer={
        adding ? (
          <form
            className="flex flex-1 flex-wrap items-center gap-2 py-1"
            onSubmit={(event) => {
              event.preventDefault();
              void handleAdd();
            }}
          >
            <Input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t("dashboardTab.serviceLinksLabelPlaceholder")}
              aria-label={t("dashboardTab.serviceLinksLabelPlaceholder")}
              className="min-w-0 flex-1"
              autoFocus
            />
            <Input
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                setError("");
              }}
              placeholder={t("dashboardTab.serviceLinksUrlPlaceholder")}
              aria-label={t("dashboardTab.serviceLinksUrlPlaceholder")}
              aria-invalid={!!error || undefined}
              className="min-w-0 flex-2"
            />
            <Button
              type="submit"
              variant="primary"
              disabled={!label.trim() || !url.trim() || saving}
            >
              {t("dashboardTab.serviceLinksAdd")}
            </Button>
            <Button variant="ghost" onClick={() => setAdding(false)}>
              {t("common.cancel")}
            </Button>
            {error && (
              <p role="alert" className="w-full text-small text-error">
                {error}
              </p>
            )}
          </form>
        ) : undefined
      }
    >
      {failed && links.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          <p role="alert" className="text-small text-error">
            {t("dashboardTab.serviceLinksLoadFailed")}
          </p>
          <Button onClick={retry}>{t("homepage.retry")}</Button>
        </div>
      ) : (
        links.length === 0 &&
        !adding && (
          <p className="px-3 py-2 text-small text-fg-dim">
            {t("dashboardTab.serviceLinksEmpty")}
          </p>
        )
      )}
      {links.map((link) => {
        const check = checks[link.id] ?? "unknown";
        return (
          <div
            key={link.id}
            className="flex h-row min-w-0 items-center gap-2 px-3 text-normal pointer-coarse:min-h-touch"
          >
            <StatusDot
              tone={check === "up" ? "ok" : check === "down" ? "bad" : "idle"}
              title={t(`dashboardTab.serviceLinksCheck.${check}`)}
            />
            <SiteIcon url={link.url} />
            <a
              href={link.url}
              target="_blank"
              rel="noreferrer noopener"
              className="min-w-0 truncate hover:text-link"
            >
              {link.label}
            </a>
            <span className="min-w-0 flex-1 truncate text-small text-fg-dim">
              {link.url.replace(/^https?:\/\//, "")}
            </span>
            <Button
              variant="ghost"
              size="icon"
              title={t("common.delete")}
              aria-label={t("common.delete")}
              onClick={() => void handleDelete(link)}
            >
              <TrashIcon />
            </Button>
          </div>
        );
      })}
    </Card>
  );
}
