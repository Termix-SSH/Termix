import { formatDateTime, formatTime } from "@/lib/format";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { ErrorLine, FormRow } from "@/components/form-row";
import { CopyIcon, LinkIcon, XIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { List, ListRow, ListRowAction } from "@/components/list";
import { PasswordInput } from "@/components/password-input";
import { Select } from "@/components/select";
import { getBasePath } from "@/lib/base-path";
import { copyToClipboard } from "@/lib/clipboard";
import { apiErrorMessage } from "@/lib/error-message";
import { isElectron } from "@/lib/electron";
import { getLinkedServerUrl } from "@/api/linked-server";
import type {
  ActiveShare,
  SharePermission,
  ShareProtocol,
} from "@/types/session-sharing/api";
import { createShare, endShare, listShareUsers } from "./sharing-api";
import { refreshShares, useSharing, type ShareTarget } from "./sharing-store";

const LINK = "";
const HOURS = [0.25, 1, 8, 24, 168];
const MIN_PASSWORD = 6;

async function guestLink(token: string, publicUrl: string | null) {
  const base =
    publicUrl ??
    (isElectron()
      ? await getLinkedServerUrl()
      : `${window.location.origin}${getBasePath()}`);
  return `${(base ?? "").replace(/\/+$/, "")}/?view=shared&token=${encodeURIComponent(token)}`;
}

/** Who may join this session, for how long, and the shares it has now. */
export function ShareDialog({
  target,
  shares,
  tabId,
  onClose,
}: {
  target: ShareTarget;
  shares: ActiveShare[];
  tabId?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const tr = (key: string, values?: Record<string, unknown>) =>
    t(`features.session-sharing.${key}`, values);
  const { publicUrl } = useSharing();
  const [users, setUsers] = useState<{ id: string; username: string }[]>([]);
  const [usersFailed, setUsersFailed] = useState(false);
  const [who, setWho] = useState(LINK);
  const [level, setLevel] = useState<SharePermission>("read-only");
  const [hours, setHours] = useState("1");
  const [password, setPassword] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const until = (iso: string) => {
    const date = new Date(iso);
    return date.toDateString() === new Date().toDateString()
      ? formatTime(date)
      : formatDateTime(date, { month: "short", year: false });
  };

  useEffect(() => {
    let live = true;
    listShareUsers().then(
      (list) => live && setUsers(list),
      () => live && setUsersFailed(true),
    );
    void refreshShares();
    return () => {
      live = false;
    };
  }, []);

  const byLink = who === LINK;
  const short = password.length > 0 && password.length < MIN_PASSWORD;

  const share = async () => {
    setBusy(true);
    setError(null);
    setLink(null);
    try {
      const made = await createShare({
        hostId: target.hostId,
        sessionId: target.sessionId,
        protocol: target.protocol as ShareProtocol,
        tabInstanceId: target.tabInstanceId ?? tabId,
        shareType: byLink ? "link" : "user",
        ...(byLink ? {} : { targetUserId: who }),
        permissionLevel: level,
        expiryHours: Number(hours),
        ...(byLink && password ? { password } : {}),
      });
      setPassword("");
      if (made.linkToken) setLink(await guestLink(made.linkToken, publicUrl));
      else toast.success(tr("dialog.shared"));
      await refreshShares();
    } catch (error) {
      setError(apiErrorMessage(error, tr("dialog.failed")));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (link && (await copyToClipboard(link)))
      toast.success(tr("dialog.copied"));
    else toast.error(tr("dialog.copyFailed"));
  };

  const end = async (id: string) => {
    try {
      await endShare(id);
    } catch {
      toast.error(tr("dialog.endFailed"));
    }
    await refreshShares();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tr("dialog.title")}</DialogTitle>
          <DialogDescription>{tr("dialog.description")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex min-w-0 flex-col gap-3"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            // The dialog is drawn in a portal, but React still bubbles this.
            event.stopPropagation();
            void share();
          }}
        >
          <FormRow label={tr("dialog.who")}>
            <Select
              value={who}
              onValueChange={setWho}
              options={[
                { value: LINK, label: tr("dialog.anyone") },
                ...users.map((user) => ({
                  value: user.id,
                  label: user.username,
                })),
              ]}
            />
          </FormRow>
          <FormRow
            label={tr("dialog.can")}
            hint={level === "read-write" ? tr("dialog.controlHint") : undefined}
          >
            <Select
              value={level}
              onValueChange={(value) => setLevel(value as SharePermission)}
              options={[
                { value: "read-only", label: tr("level.read-only") },
                { value: "read-write", label: tr("level.read-write") },
              ]}
            />
          </FormRow>
          <FormRow label={tr("dialog.for")}>
            <Select
              value={hours}
              onValueChange={setHours}
              options={HOURS.map((value) => ({
                value: String(value),
                label:
                  value < 1
                    ? tr("dialog.minutes", { count: value * 60 })
                    : value < 24
                      ? tr("dialog.hours", { count: value })
                      : tr("dialog.days", { count: value / 24 }),
              }))}
            />
          </FormRow>
          {byLink && (
            <FormRow
              label={tr("dialog.password")}
              error={
                short
                  ? tr("dialog.passwordShort", { count: MIN_PASSWORD })
                  : undefined
              }
            >
              <PasswordInput
                autoComplete="new-password"
                placeholder={tr("dialog.optional")}
                maxLength={200}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </FormRow>
          )}
          {usersFailed && <ErrorLine>{tr("dialog.usersFailed")}</ErrorLine>}
          {error && <ErrorLine>{error}</ErrorLine>}
          <DialogFooter>
            <Button
              type="submit"
              variant="primary"
              busy={busy}
              disabled={short}
            >
              {tr(byLink ? "dialog.create" : "share")}
            </Button>
          </DialogFooter>
        </form>
        {link && (
          <div className="flex flex-col gap-1">
            <div className="flex min-w-0 gap-2">
              <Input
                readOnly
                aria-label={tr("dialog.link")}
                value={link}
                onFocus={(event) => event.target.select()}
              />
              <Button onClick={() => void copy()}>
                <CopyIcon />
                {t("common.copy")}
              </Button>
            </div>
            <span className="text-small text-fg-dim">{tr("dialog.once")}</span>
          </div>
        )}
        <List
          label={tr("dialog.current")}
          className="max-h-list overflow-y-auto"
        >
          {shares.map((item) => {
            const name =
              item.shareType === "link"
                ? tr(item.hasPassword ? "dialog.withPassword" : "dialog.link")
                : (item.targetUsername ?? tr("dialog.someone"));
            return (
              <ListRow
                key={item.id}
                icon={
                  item.shareType === "link" ? (
                    <LinkIcon />
                  ) : (
                    <UserAvatar userId={item.targetUserId} />
                  )
                }
                title={name}
                detail={[
                  tr(`level.${item.permissionLevel}`),
                  tr("dialog.until", {
                    time: until(item.expiresAt),
                  }),
                  // A person's own share already has their name.
                  ...(item.shareType === "link" ? new Set(item.viewers) : []),
                ].join(" | ")}
                end={
                  item.watching > 0
                    ? tr("watching", { count: item.watching })
                    : undefined
                }
                actions={
                  <ListRowAction
                    label={tr("dialog.end", { name })}
                    tone="destructive"
                    onClick={() => void end(item.id)}
                  >
                    <XIcon />
                  </ListRowAction>
                }
              />
            );
          })}
        </List>
      </DialogContent>
    </Dialog>
  );
}
