import { formatDate } from "@/lib/format";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTabs, useTranslation, type PluginHostRecord } from "@/app-api";
import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { asksForFactor } from "@/auth/step-up";
import { Button, IconButton } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import {
  ArrowLeftIcon,
  GlobeIcon,
  LinkExternalIcon,
  ShieldIcon,
  SyncIcon,
  XIcon,
} from "@/components/icons";
import { List, ListRow } from "@/components/list";
import { ActionRow, Pane } from "@/components/pane";
import { isElectron } from "@/lib/electron";
import type { WebEndpoint } from "../../../backend/features/web-endpoint/config";
import {
  launchPage,
  openPageWindow,
  signInToPage,
  type OpenedPage,
  type PageCertificate,
  type PageError,
} from "./api";
import { mayOpenDirectly } from "./cookie-site";
import {
  DIRECT_SANDBOX,
  PAGE_SANDBOX,
  readPageMessage,
  walked,
  type PageProblem,
} from "./frame-messages";
import { NativePage, type NativePageHandle } from "./NativePage";
import { openPage, pagesOf, tunnelEndpoint, type TunnelPage } from "./pages";
import { SignInDialog } from "./SignInDialog";

type Session =
  | { status: "connecting" }
  | {
      status: "failed";
      code?: string;
      message: string;
      requestTab?: string | null;
      verify?: boolean;
      certificate?: PageCertificate;
    }
  | { status: "open"; opened: OpenedPage };

/** The refusals this screen has its own words for. */
const REFUSED: Record<string, string> = {
  "server-targets-off": "refused.serverTargetsOff",
  "no-page": "tab.notFound",
  "not-synced": "refused.notSynced",
};

/** These get better with a retry, so they are shown as a failed connect. */
const HOST_KEY: Record<string, string> = {
  "host-key-new": "refused.hostKeyNew",
  "host-key-changed": "refused.hostKeyChanged",
};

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
            onClick={() => openPage(props.host, entry, tabs)}
          />
        ))}
      </List>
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
  const [session, setSession] = useState<Session>({ status: "connecting" });
  const native = useRef<NativePageHandle>(null);
  const [asking, setAsking] = useState<{ again: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // A new address or number loads the frame again. The frame is replaced, so
  // the browser's own history stays out of it.
  const [shown, setShown] = useState({ path: "/", load: 0 });
  const [trail, setTrail] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<{
    problem: PageProblem;
    url?: string;
  } | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // The next page that says it is ready stands for the one asked for.
  const asked = useRef(false);
  const triedLogin = useRef(false);
  const run = useRef(0);

  const hostName = host.name || host.ip;
  // A tunnel's port is on the listening machine, not at the host's address.
  const address = `${page.scheme}://${tunnel ? "localhost" : host.ip}:${page.port}`;

  const load = useCallback((path: string) => {
    asked.current = true;
    setProblem(null);
    setLoaded(false);
    setShown((now) => ({ path, load: now.load + 1 }));
  }, []);

  const launch = useCallback(
    async (options: { trust?: string; path?: string } = {}) => {
      const current = ++run.current;
      setSession({ status: "connecting" });
      setAsking(null);
      setNotice(null);
      try {
        const opened = await launchPage(
          host,
          page.id,
          options.trust,
          tunnel?.scheme,
        );
        if (current !== run.current) return;
        const path =
          options.path ?? (opened.mode === "page" ? opened.start : "/");
        if (!options.path) setTrail([path]);
        load(path);
        setSession({ status: "open", opened });
      } catch (error) {
        if (current !== run.current) return;
        const { code, message, requestTab, requestKind, certificate } =
          error as PageError;
        const access = code === "access-required" || code === "access-denied";
        setSession({
          status: "failed",
          code,
          message,
          requestTab: access ? requestTab : null,
          verify: requestKind === "verify",
          certificate,
        });
      }
    },
    [host, page.id, tunnel?.scheme, load],
  );

  // An edited address opens anew. A renamed host or page doesn't.
  const launchRef = useRef(launch);
  launchRef.current = launch;
  const target = JSON.stringify([
    host.id,
    host.ip,
    page.scheme,
    page.port,
    page.path,
    page.access,
    page.termixRoute,
  ]);
  useEffect(() => {
    void launchRef.current();
    return () => {
      run.current += 1;
    };
  }, [target]);

  const opened = session.status === "open" ? session.opened : null;
  const framed = opened?.mode === "page" ? opened : null;
  const here = trail.at(-1) ?? shown.path;

  useEffect(() => {
    if (!framed) return;
    const onMessage = (event: MessageEvent) => {
      const message = readPageMessage(event, frame.current?.contentWindow);
      if (!message) return;
      if (message.type === "open") {
        // Only for a click. The page can't open windows on its own.
        if (navigator.userActivation?.isActive !== false) {
          window.open(message.url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      if (message.type === "blocked") {
        setNotice((now) => now ?? "blocked");
        return;
      }
      setLoaded(true);
      if (message.type === "problem") {
        if (message.problem === "expired") {
          // Idle for long, or signed out and in again.
          void launchRef.current({ path: here });
        } else if (message.problem === "login") {
          setAsking({ again: triedLogin.current });
        } else setProblem(message);
        return;
      }
      if (message.type === "ready") {
        triedLogin.current = false;
        setProblem(null);
      }
      const replaces = message.type === "ready" && asked.current;
      asked.current = false;
      setTrail((now) =>
        replaces
          ? [...now.slice(0, -1), message.path]
          : walked(now, message.path),
      );
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [framed, here]);

  const back = () => {
    if (opened?.mode === "view") native.current?.back();
    else {
      const next = trail.slice(0, -1);
      setTrail(next);
      load(next.at(-1) ?? "/");
    }
  };
  const reload = () => {
    if (opened?.mode === "view") native.current?.reload();
    else load(here);
  };

  const openWindow = async () => {
    if (opened?.mode === "direct") {
      window.open(opened.url, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      await openPageWindow(host, page.id);
    } catch {
      setNotice("windowFailed");
    }
  };

  const signIn = async (username: string, password: string) => {
    setAsking(null);
    if (opened?.mode === "view") {
      native.current?.signIn(username, password);
      triedLogin.current = true;
      return;
    }
    if (!framed) return;
    try {
      await signInToPage(framed.origin, framed.ticket, username, password);
      triedLogin.current = true;
      load(here);
    } catch {
      void launch({ path: here });
    }
  };

  const closeTab = tabId ? () => tabs.closeTab(tabId) : false;

  if (session.status !== "open") {
    const failed = session.status === "failed" ? session : null;
    const certificate = failed?.certificate;
    const requestTab = failed?.requestTab;
    const words = failed?.code ? REFUSED[failed.code] : undefined;
    const hostKey = failed?.code ? HOST_KEY[failed.code] : undefined;
    return (
      <Pane className="relative h-full w-full">
        {failed &&
          asksForFactor({
            requestTab,
            requestKind: failed.verify ? "verify" : undefined,
          }) && (
            <ConnectVerifyPrompt
              onVerified={() => void launch()}
              onCancel={() => setSession({ ...failed, requestTab: "" })}
            />
          )}
        <ConnectionScreen
          status={failed ? "error" : "connecting"}
          host={`${hostName} | ${page.label}`}
          message={t("tab.connecting")}
          detail={address}
          errorDetail={hostKey ? t(hostKey) : failed?.message}
          unavailable={
            certificate
              ? {
                  title: t(
                    certificate.changed
                      ? "certificate.changed"
                      : "certificate.untrusted",
                  ),
                  hint: t("certificate.details", {
                    subject: certificate.subject,
                    issuer: certificate.issuer,
                    date: formatDate(certificate.validTo),
                    fingerprint: spaced(certificate.fingerprint),
                  }),
                  action: (
                    <Button
                      variant="primary"
                      onClick={() =>
                        void launch({ trust: certificate.fingerprint })
                      }
                    >
                      {t("certificate.trust")}
                    </Button>
                  ),
                }
              : words
                ? { title: t(words) }
                : null
          }
          onManualRetry={() => void launch()}
          onEditHost={requestTab ? undefined : onEditHost}
          onClose={closeTab}
          extraActions={
            requestTab ? (
              <Button
                onClick={() =>
                  tabs.openSingletonTab(requestTab, {
                    data: { hostId: Number(host.id) },
                  })
                }
              >
                <ShieldIcon />
                {t(failed?.verify ? "tab.verifyAccess" : "tab.requestAccess")}
              </Button>
            ) : undefined
          }
        />
      </Pane>
    );
  }

  const stuck =
    opened?.mode === "direct" ? directProblem(opened.url) : problem?.problem;
  const elsewhere = problem?.problem === "elsewhere" ? problem.url : undefined;
  const canBack = opened?.mode === "view" || trail.length > 1;

  return (
    <Pane className="flex h-full w-full flex-col">
      <ActionRow
        aria-label={t("tab.controls")}
        end={
          !standalone &&
          !tunnel &&
          stuck !== "sameSite" && (
            <IconButton
              label={t("tab.openWindow")}
              onClick={() => void openWindow()}
            >
              <LinkExternalIcon />
            </IconButton>
          )
        }
      >
        {opened?.mode !== "direct" && (
          <IconButton label={t("tab.back")} disabled={!canBack} onClick={back}>
            <ArrowLeftIcon />
          </IconButton>
        )}
        <IconButton label={t("tab.reload")} onClick={reload}>
          <SyncIcon />
        </IconButton>
        <span className="min-w-0 truncate font-mono text-small text-fg-dim">
          {address}
          {framed ? here : (page.path ?? "/")}
        </span>
      </ActionRow>
      {notice && (
        <Pane edge="top" className="flex shrink-0 items-center gap-2 px-3 py-1">
          <p role="status" className="min-w-0 flex-1 text-small text-fg-dim">
            {t(`notice.${notice}`)}
          </p>
          <IconButton label={t("common.close")} onClick={() => setNotice(null)}>
            <XIcon />
          </IconButton>
        </Pane>
      )}
      <Pane edge="top" className="relative flex min-h-0 w-full flex-1 flex-col">
        {stuck && stuck !== "login" && stuck !== "expired" ? (
          <ConnectionScreen
            status="error"
            host={`${hostName} | ${page.label}`}
            detail={address}
            errorDetail={t(`problem.${stuck}`)}
            onManualRetry={
              stuck === "unreachable"
                ? () => void launch({ path: here })
                : undefined
            }
            onClose={closeTab}
            extraActions={
              elsewhere ? (
                <Button
                  onClick={() =>
                    window.open(elsewhere, "_blank", "noopener,noreferrer")
                  }
                >
                  <LinkExternalIcon />
                  {t("tab.openAddress", { address: new URL(elsewhere).host })}
                </Button>
              ) : stuck === "mixed" ? (
                <Button variant="primary" onClick={() => void openWindow()}>
                  <LinkExternalIcon />
                  {t("tab.openWindow")}
                </Button>
              ) : undefined
            }
          />
        ) : opened?.mode === "view" ? (
          <NativePage
            grant={opened.grant}
            hidden={!isVisible}
            handle={native}
            onFailed={() =>
              setSession({ status: "failed", message: t("tab.viewFailed") })
            }
            onLogin={() => setAsking({ again: triedLogin.current })}
          />
        ) : (
          <>
            {!loaded && (
              <ConnectionScreen
                overlay
                status="connecting"
                host={`${hostName} | ${page.label}`}
                message={t("tab.loading")}
                detail={address}
                onClose={false}
              />
            )}
            {opened && (
              <PageFrame
                key={shown.load}
                frame={frame}
                title={`${hostName} | ${page.label}`}
                url={framed ? framed.url + shown.path : directUrl(opened)}
                direct={!framed}
                onLoad={() => setLoaded(true)}
              />
            )}
          </>
        )}
      </Pane>
      {asking && (
        <SignInDialog
          page={page.label}
          again={asking.again}
          onSubmit={(username, password) => void signIn(username, password)}
          onCancel={() => setAsking(null)}
        />
      )}
    </Pane>
  );
}

function PageFrame({
  frame,
  title,
  url,
  direct,
  onLoad,
}: {
  frame: React.RefObject<HTMLIFrameElement | null>;
  title: string;
  url: string;
  direct: boolean;
  onLoad: () => void;
}) {
  return (
    <iframe
      ref={(element) => {
        frame.current = element;
        if (!element || element.src) return;
        // Set before the first request, so no cookie goes along where the
        // browser can do that.
        if (direct && "credentialless" in element)
          element.credentialless = true;
        element.src = url;
      }}
      title={title}
      sandbox={direct ? DIRECT_SANDBOX : PAGE_SANDBOX}
      allow="fullscreen"
      referrerPolicy="no-referrer"
      className="block h-full w-full"
      onLoad={onLoad}
    />
  );
}

function directUrl(opened: OpenedPage): string {
  return opened.mode === "direct" ? opened.url : "about:blank";
}

/** Why a page the browser gets itself can't be shown in this tab. */
function directProblem(url: string): "sameSite" | "mixed" | undefined {
  if (!isElectron() && !mayOpenDirectly(url)) return "sameSite";
  return window.location.protocol === "https:" && url.startsWith("http:")
    ? "mixed"
    : undefined;
}

/** A long fingerprint that can break over lines. */
function spaced(fingerprint: string): string {
  return fingerprint.replace(/((?:[0-9A-F]{2}:){3}[0-9A-F]{2}):/gi, "$1 ");
}
