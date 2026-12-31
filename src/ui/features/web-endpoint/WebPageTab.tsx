import { useRef, useState } from "react";
import { useTabs, useTranslation, type PluginHostRecord } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import {
  ArrowLeftIcon,
  GlobeIcon,
  LinkExternalIcon,
  SyncIcon,
  XIcon,
} from "@/components/icons";
import { List, ListRow } from "@/components/list";
import { ActionRow, Pane } from "@/components/pane";
import type { WebEndpoint } from "../../../backend/features/web-endpoint/config";
import { openPageWindow, signInToPage, type OpenedPage } from "./api";
import { NativePage, type NativePageHandle } from "./NativePage";
import { FramedPage, PageStuck } from "./PageBody";
import { PageConnect } from "./PageConnect";
import { stuckOn } from "./stuck";
import { openPage, pagesOf, tunnelEndpoint, type TunnelPage } from "./pages";
import { SignInDialog } from "./SignInDialog";
import { useFramePath, usePageMessages } from "./use-page-frame";
import { usePageSession } from "./use-page-session";

interface WebPageTabProps {
  host: PluginHostRecord;
  endpointId?: string;
  /** A running tunnel to show, in place of a saved page. */
  tunnel?: TunnelPage;
  isVisible?: boolean;
  /** Already in a window of its own. */
  standalone?: boolean;
  tabId?: string;
  onEditHost?: () => void;
}

/** One web page of a host, or the list to pick one from. */
export function WebPageTab({ endpointId, tunnel, ...props }: WebPageTabProps) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const pages = pagesOf(props.host);
  const page = pages.find((entry) => entry.id === endpointId);

  if (tunnel) {
    return (
      <OpenPage
        key={tunnel.name}
        page={tunnelEndpoint(tunnel)}
        tunnel={tunnel}
        {...props}
      />
    );
  }
  if (page) return <OpenPage key={page.id} page={page} {...props} />;
  if (endpointId || pages.length === 0) {
    return (
      <Pane className="relative h-full w-full">
        <ConnectionScreen
          status="error"
          unavailable={{
            title: t(endpointId ? "tab.notFound" : "tab.noPages"),
            action: props.onEditHost && (
              <Button onClick={props.onEditHost}>{t("tab.editHost")}</Button>
            ),
          }}
        />
      </Pane>
    );
  }
  return (
    <Pane className="flex h-full w-full flex-col">
      <List fill endLine label={t("webPages.title")}>
        {pages.map((entry) => (
          <ListRow
            key={entry.id}
            icon={<GlobeIcon />}
            title={entry.label}
            detail={`${entry.scheme}://${props.host.ip}:${entry.port}${entry.path ?? "/"}`}
            onOpen={() => openPage(props.host, entry, tabs)}
            onSelect={() => openPage(props.host, entry, tabs)}
          />
        ))}
      </List>
    </Pane>
  );
}

/** Asks for the login a page wants and hands it over. */
function usePageSignIn(
  opened: OpenedPage | null,
  native: React.RefObject<NativePageHandle | null>,
  reloadFrame: () => void,
  relaunch: () => void,
) {
  const [asking, setAsking] = useState<{ last: string | null } | null>(null);
  // The name sent last, until the page takes it.
  const tried = useRef<string | null>(null);

  const signIn = async (username: string, password: string) => {
    setAsking(null);
    if (opened?.mode === "view") {
      native.current?.signIn(username, password);
      tried.current = username;
      return;
    }
    if (opened?.mode !== "page") return;
    try {
      await signInToPage(opened.origin, opened.ticket, username, password);
      tried.current = username;
      reloadFrame();
    } catch {
      relaunch();
    }
  };

  return {
    asking,
    ask: () => setAsking({ last: tried.current }),
    cancel: () => setAsking(null),
    worked: () => {
      tried.current = null;
    },
    signIn,
  };
}

/** Back, reload, the address and the window button. */
function PageControls({
  address,
  back,
  onReload,
  onOpenWindow,
}: {
  address: string;
  /** Missing where the browser gets the page itself. */
  back?: { enabled: boolean; go: () => void };
  onReload: () => void;
  onOpenWindow?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ActionRow
      aria-label={t("tab.controls")}
      end={
        onOpenWindow && (
          <IconButton label={t("tab.openWindow")} onClick={onOpenWindow}>
            <LinkExternalIcon />
          </IconButton>
        )
      }
    >
      {back && (
        <IconButton
          label={t("tab.back")}
          disabled={!back.enabled}
          onClick={back.go}
        >
          <ArrowLeftIcon />
        </IconButton>
      )}
      <IconButton label={t("tab.reload")} onClick={onReload}>
        <SyncIcon />
      </IconButton>
      <span className="min-w-0 truncate font-mono text-small text-fg-dim">
        {address}
      </span>
    </ActionRow>
  );
}

function Notice({ text, onClose }: { text: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Pane edge="top" className="flex shrink-0 items-center gap-2 px-3 py-1">
      <p role="status" className="min-w-0 flex-1 text-small text-fg-dim">
        {t(`notice.${text}`)}
      </p>
      <IconButton label={t("common.close")} onClick={onClose}>
        <XIcon />
      </IconButton>
    </Pane>
  );
}

function OpenPage({
  host,
  page,
  isVisible = true,
  standalone = false,
  tabId,
  onEditHost,
  tunnel,
}: Omit<WebPageTabProps, "endpointId"> & { page: WebEndpoint }) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const native = useRef<NativePageHandle>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const path = useFramePath();
  const closeSignIn = useRef(() => {});
  const { session, setSession, launch, launchRef } = usePageSession(
    host,
    page,
    tunnel,
    path.show,
    () => {
      closeSignIn.current();
      setNotice(null);
    },
  );
  const opened = session.status === "open" ? session.opened : null;
  const login = usePageSignIn(
    opened,
    native,
    () => path.load(path.here),
    () => void launch({ path: path.here }),
  );
  closeSignIn.current = login.cancel;

  usePageMessages(opened?.mode === "page", {
    frame,
    path,
    onBlocked: () => setNotice((now) => now ?? "blocked"),
    onExpired: () => void launchRef.current({ path: path.here }),
    onLogin: login.ask,
    onReady: login.worked,
  });

  const title = `${host.name || host.ip} | ${page.label}`;
  // A tunnel's port is on the listening machine, not at the host's address.
  const address = `${page.scheme}://${tunnel ? "localhost" : host.ip}:${page.port}`;
  const closeTab = tabId ? () => tabs.closeTab(tabId) : false;

  if (session.status !== "open") {
    const failed = session.status === "failed" ? session : null;
    return (
      <PageConnect
        failed={failed}
        hostId={Number(host.id)}
        title={title}
        address={address}
        launch={launch}
        onCancelVerify={() =>
          failed && setSession({ ...failed, requestTab: "" })
        }
        onEditHost={onEditHost}
        onClose={closeTab}
      />
    );
  }

  const inView = session.opened.mode === "view";
  const stuck = stuckOn(session.opened, path.problem);

  const openWindow = async () => {
    if (session.opened.mode === "direct") {
      window.open(session.opened.url, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      await openPageWindow(host, page.id);
    } catch {
      setNotice("windowFailed");
    }
  };

  let body: React.ReactNode;
  if (stuck) {
    body = (
      <PageStuck
        problem={stuck}
        elsewhere={
          path.problem?.problem === "elsewhere" ? path.problem.url : undefined
        }
        title={title}
        address={address}
        onRetry={() => void launch({ path: path.here })}
        onOpenWindow={() => void openWindow()}
        onClose={closeTab}
      />
    );
  } else if (session.opened.mode === "view") {
    body = (
      <NativePage
        grant={session.opened.grant}
        hidden={!isVisible}
        handle={native}
        onFailed={() =>
          setSession({ status: "failed", message: t("tab.viewFailed") })
        }
        onLogin={login.ask}
      />
    );
  } else {
    body = (
      <FramedPage
        frame={frame}
        opened={session.opened}
        path={path.shown.path}
        load={path.shown.load}
        loaded={path.loaded}
        title={title}
        address={address}
        onLoad={() => path.setLoaded(true)}
      />
    );
  }

  return (
    <Pane className="flex h-full w-full flex-col">
      <PageControls
        address={`${address}${session.opened.mode === "page" ? path.here : (page.path ?? "/")}`}
        back={
          session.opened.mode === "direct"
            ? undefined
            : {
                enabled: inView || path.canBack,
                go: () => (inView ? native.current?.back() : path.back()),
              }
        }
        onReload={() =>
          inView ? native.current?.reload() : path.load(path.here)
        }
        onOpenWindow={
          standalone || tunnel || stuck === "sameSite"
            ? undefined
            : () => void openWindow()
        }
      />
      {notice && <Notice text={notice} onClose={() => setNotice(null)} />}
      <Pane edge="top" className="relative flex min-h-0 w-full flex-1 flex-col">
        {body}
      </Pane>
      {login.asking && (
        <SignInDialog
          page={page.label}
          last={login.asking.last}
          onSubmit={(username, password) =>
            void login.signIn(username, password)
          }
          onCancel={login.cancel}
        />
      )}
    </Pane>
  );
}
