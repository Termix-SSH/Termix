import "@/i18n/parts/host-link-dialog";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button, ButtonGroup } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { CopyIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { getBasePath } from "@/lib/base-path";
import { copyToClipboard } from "@/lib/clipboard";
import { isElectron } from "@/lib/electron";
import { getLinkedServerUrl } from "@/lib/linked-server";
import { appHostLink, webHostLink } from "@/types/host-link";
import type { Host } from "@/types/ui-types";
import { hostLinkOf } from "./host-link-of";

type Kind = "web" | "app";

/** This server's address as another device reaches it, or "" for none. */
async function serverUrl(): Promise<string> {
  if (isElectron()) return (await getLinkedServerUrl()) ?? "";
  return `${window.location.origin}${getBasePath()}`;
}

/** A QR code and a link that add this host on another device. */
export function HostLinkDialog({
  host,
  onClose,
}: {
  host: Host;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [server, setServer] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("web");
  const [image, setImage] = useState("");

  useEffect(() => {
    let cancelled = false;
    serverUrl()
      .catch(() => "")
      .then((url) => {
        if (!cancelled) setServer(url);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const link = useMemo(() => {
    if (server === null) return "";
    const data = hostLinkOf(host);
    return server && kind === "web"
      ? webHostLink(server, data)
      : appHostLink(data);
  }, [host, server, kind]);

  useEffect(() => {
    if (!link) return;
    let cancelled = false;
    void import("qrcode")
      .then(({ default: qr }) => qr.toDataURL(link, { margin: 2, width: 480 }))
      .then((url) => {
        if (!cancelled) setImage(url);
      })
      // Too much data for one code; the link still copies.
      .catch(() => {
        if (!cancelled) setImage("");
      });
    return () => {
      cancelled = true;
    };
  }, [link]);

  async function copy() {
    if (await copyToClipboard(link)) toast.success(t("hostLinkDialog.copied"));
    else toast.error(t("hostLinkDialog.copyFailed"));
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* Events in a portal still reach the host row behind it. */}
      <DialogContent
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>
            {t("hostLinkDialog.title", { name: host.name || host.ip })}
          </DialogTitle>
          <DialogDescription>
            {t("hostLinkDialog.description")}
          </DialogDescription>
        </DialogHeader>
        {server && (
          <ButtonGroup
            label={t("hostLinkDialog.opensIn")}
            value={kind}
            onChange={(next) => setKind(next as Kind)}
            items={[
              { value: "web", label: t("hostLinkDialog.web") },
              { value: "app", label: t("hostLinkDialog.app") },
            ]}
          />
        )}
        {image && (
          <img
            src={image}
            alt={t("hostLinkDialog.qrAlt")}
            className="w-full max-w-side-list self-center rounded-control"
          />
        )}
        <Input
          readOnly
          aria-label={t("hostLinkDialog.link")}
          value={link}
          onFocus={(event) => event.target.select()}
        />
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button type="button" variant="primary" onClick={() => void copy()}>
            <CopyIcon />
            {t("hostLinkDialog.copy")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
