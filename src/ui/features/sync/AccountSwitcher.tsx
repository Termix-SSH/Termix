import { useCallback, useEffect, useState } from "react";
import {
  CheckIcon,
  PeopleIcon,
  PersonIcon,
  PlusIcon,
  TrashIcon,
} from "@/components/icons";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";
import { StatusDot } from "@/components/status";
import { toast } from "sonner";
import { useCurrentUser, usePluginApi, useTranslation } from "@/app-api";
import { isDesktop, reloadApp, type DesktopAccount } from "./follow-active";
import { useConfirm } from "@/components/surface/surface-scope";

interface WebAccount {
  userId: string;
  username: string;
  current: boolean;
}

interface Row {
  id: string;
  title: string;
  detail: string;
  active: boolean;
  /** Colour of the small status dot, if the row has one. */
  state?: "ok" | "busy" | "bad";
}

function errorMessage(error: unknown): string {
  const data = (error as { response?: { data?: { error?: string } } })?.response
    ?.data;
  if (data?.error) return data.error;
  return error instanceof Error ? error.message : String(error);
}

const TONE = { ok: "ok", busy: "warn", bad: "bad" } as const;

function stateOf(status: string | null): Row["state"] {
  if (status === "idle") return "ok";
  if (status === "syncing") return "busy";
  if (status === "offline" || status === "error" || status === "signed_out") {
    return "bad";
  }
  return undefined;
}

/**
 * "Switch account" in the account menu: a sub menu with every account, a
 * check on the one in use, Add, and Remove for the others.
 */
function AccountMenu({
  rows,
  onPick,
  onRemove,
  addLabel,
  onAdd,
  onOpen,
}: {
  rows: Row[];
  onPick: (id: string) => void;
  onRemove: (row: Row) => void;
  addLabel: string;
  onAdd: () => void;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const others = rows.filter((row) => !row.active);
  return (
    <DropdownMenuSub onOpenChange={(open) => open && onOpen()}>
      <DropdownMenuSubTrigger>
        <PeopleIcon />
        {t("accounts.switch")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label={t("accounts.title")}>
        <DropdownMenuLabel>{t("accounts.title")}</DropdownMenuLabel>
        {rows.map((row) => (
          <DropdownMenuItem
            key={row.id}
            className="h-auto min-h-row py-1"
            aria-current={row.active || undefined}
            onSelect={row.active ? undefined : () => onPick(row.id)}
          >
            <PersonIcon />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{row.title}</span>
              <span className="truncate text-small text-fg-dim">
                {row.detail}
              </span>
            </span>
            {row.state && <StatusDot tone={TONE[row.state]} />}
            {row.active && <CheckIcon />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onAdd}>
          <PlusIcon />
          {addLabel}
        </DropdownMenuItem>
        {others.map((row) => (
          <DropdownMenuItem
            key={`remove-${row.id}`}
            variant="danger"
            onSelect={() => onRemove(row)}
          >
            <TrashIcon />
            {t("accounts.removeLabel", { name: row.title })}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function DesktopSwitcher() {
  const { t } = useTranslation();
  const api = usePluginApi();
  const confirm = useConfirm();
  const [accounts, setAccounts] = useState<DesktopAccount[]>([]);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ accounts: DesktopAccount[] }>(
        "/accounts",
      );
      setAccounts(data.accounts);
    } catch {
      setAccounts([]);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  async function switchTo(id: string) {
    try {
      const { data } = await api.post<{ token?: string }>("/accounts/switch", {
        userId: id,
      });
      reloadApp(data.token);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  async function addServer() {
    try {
      const { data } = await api.post<{ id: string }>("/accounts");
      await switchTo(data.id);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  const rows: Row[] = accounts.map((account) => ({
    id: account.id,
    title: account.linked
      ? (account.serverName ?? account.serverUrl ?? account.username)
      : t("accounts.thisDevice"),
    detail: account.linked
      ? `${account.username} | ${account.serverUrl ?? ""}`
      : t("accounts.notLinked"),
    active: account.active,
    state: stateOf(account.status),
  }));

  async function remove(row: Row) {
    const ok = await confirm({
      title: t("accounts.removeTitle"),
      description: t("accounts.removeDescription", { name: row.title }),
    });
    if (!ok) return;
    try {
      await api.delete(`/accounts/${row.id}`);
      await load();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  if (rows.length === 0) return null;

  return (
    <AccountMenu
      rows={rows}
      onPick={(id) => void switchTo(id)}
      onRemove={(row) => void remove(row)}
      addLabel={t("accounts.addServer")}
      onAdd={() => void addServer()}
      onOpen={() => void load()}
    />
  );
}

function WebSwitcher() {
  const { t } = useTranslation();
  const api = usePluginApi();
  const [accounts, setAccounts] = useState<WebAccount[]>([]);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ ring: boolean; accounts: WebAccount[] }>(
        "/web/accounts",
      );
      if (data.ring && !data.accounts.some((account) => account.current)) {
        // This browser started adding an account and this one just signed in.
        await api.post("/web/accounts/attach");
        const next = await api.get<{ ring: boolean; accounts: WebAccount[] }>(
          "/web/accounts",
        );
        setAccounts(next.data.accounts);
        return;
      }
      setAccounts(data.accounts);
    } catch {
      setAccounts([]);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  async function switchTo(userId: string) {
    try {
      await api.post("/web/accounts/switch", { userId });
      reloadApp();
    } catch (error) {
      toast.error(errorMessage(error));
      await load();
    }
  }

  async function addAccount() {
    try {
      await api.post("/web/accounts/begin");
      reloadApp();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  async function signOut(row: Row) {
    try {
      await api.delete(`/web/accounts/${row.id}`);
      await load();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  const me = useCurrentUser();
  const list: WebAccount[] =
    accounts.length > 0 || !me
      ? accounts
      : [{ userId: me.userId, username: me.username, current: true }];
  const rows: Row[] = list.map((account) => ({
    id: account.userId,
    title: account.username,
    detail: account.current
      ? t("accounts.signedIn")
      : t("accounts.signedInHere"),
    active: account.current,
  }));

  return (
    <AccountMenu
      rows={rows}
      onPick={(id) => void switchTo(id)}
      onRemove={(row) => void signOut(row)}
      addLabel={t("accounts.addAccount")}
      onAdd={() => void addAccount()}
      onOpen={() => void load()}
    />
  );
}

export function AccountSwitcher() {
  return isDesktop() ? <DesktopSwitcher /> : <WebSwitcher />;
}
