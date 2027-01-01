import { Suspense, lazy, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { CheckCircleIcon } from "@/components/icons";
import { ShortFormLayout } from "@/components/layouts/layouts";
import { Pane } from "@/components/pane";
import { ViewTabs } from "@/components/view-tabs";
import { useUiPreferencesContext } from "@/contexts/ui-preferences";
import { FirstRunLine } from "@/features/telemetry/FirstRunLine";
import { usePermissions } from "@/hooks/use-permissions";
import { isElectron } from "@/lib/electron";
import { isEmbeddedAuthFrame, isInElectronWebView } from "@/lib/embedded-frame";
import { IMPORT_FROM_APP } from "@/hosts/import-action";
import { invokeAction } from "@/registry/action-registry";
import { TITLE_BAR_OFFSET } from "@/shell/TitleBar";
import { useShell } from "@/shell/controller/shell-context";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import { clearFirstRun, isFirstRunMarked } from "@/lib/stored-login";
import { FIRST_RUN_ID, shouldShowFirstRun } from "./first-run-state";
import { useInertOutside } from "@/lib/use-inert-outside";
import { lazyPart } from "@/lib/lazy-part";

const LinkServer = lazy(() => import("./LinkServer"));
// The host form loads only when the first run shows.
const FirstHostForm = lazyPart(() =>
  import("@/hosts/editor/AddHostPage").then((m) => m.FirstHostForm),
);
const RestoreBackup = lazyPart(() =>
  import("./RestoreBackup").then((m) => m.RestoreBackup),
);

type Screen = "host" | "linked" | "done";
type Start = "host" | "link" | "restore";

function Heading({ title, text }: { title: string; text: string }) {
  return (
    <header className="flex flex-col gap-1">
      <h1 className="text-title font-strong">{title}</h1>
      <p className="text-normal text-fg-dim">{text}</p>
    </header>
  );
}

/**
 * The first run, over the shell: add a first host (or import), or on the
 * desktop link a remote server or restore a backup instead, then done. Two short screens after
 * making the account, every one skippable. Shown once, never to updated installs.
 */
export function FirstRun() {
  const { t } = useTranslation();
  const prefs = useUiPreferencesContext();
  const hosts = useShell((shell) => shell.hosts);
  const tabs = useShell((shell) => ({
    connectHost: shell.tabs.connectHost,
    openSingleton: shell.tabs.openSingleton,
  }));
  const { has } = usePermissions();
  const [justCreated] = useState(isFirstRunMarked);
  const [screen, setScreen] = useState<Screen>("host");
  const [closed, setClosed] = useState(false);
  const [start, setStart] = useState<Start>("host");
  const localDesktop = isElectron() && !isInElectronWebView();

  const show =
    !!prefs?.loaded &&
    shouldShowFirstRun({
      state: prefs.preferences.onboarding,
      justCreated,
      localDesktop,
      hostCount: hosts.loaded ? hosts.list.length : null,
      borrowed:
        isEmbeddedAuthFrame() ||
        new URLSearchParams(window.location.search).has("view"),
    });
  const hidden = closed || (screen === "host" && !show);
  const box = useRef<HTMLDivElement>(null);
  useInertOutside(box, !hidden);
  if (hidden) return null;

  const finish = (skipped: boolean) => {
    prefs?.markOnboardingSeen(
      { [FIRST_RUN_ID]: 1 },
      { completed: true, skipped },
    );
    clearFirstRun();
    setClosed(true);
  };

  const openImport = () => {
    finish(false);
    // The import opens on the Hosts page, which stays when it can't.
    tabs.openSingleton("hosts");
    invokeAction(IMPORT_FROM_APP).catch(() => {});
  };

  const skip = (
    <Button variant="ghost" className="me-auto" onClick={() => finish(true)}>
      {t("firstRun.skip")}
    </Button>
  );

  const starts = localDesktop && (
    <ViewTabs<Start>
      label={t("firstRun.startLabel")}
      value={start}
      onChange={setStart}
      tabs={[
        { id: "host", label: t("firstRun.addHost") },
        { id: "link", label: t("firstRun.linkServer") },
        { id: "restore", label: t("firstRun.restore") },
      ]}
    />
  );

  return (
    <Pane
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label={t("firstRun.label")}
      data-slot="first-run"
      className="screen-fill z-40 flex"
      style={{ paddingTop: TITLE_BAR_OFFSET }}
    >
      {screen === "done" || screen === "linked" ? (
        <ShortFormLayout
          header={
            <Heading
              title={t("firstRun.doneTitle")}
              text={t("firstRun.doneText")}
            />
          }
          footer={
            <Button variant="primary" autoFocus onClick={() => finish(false)}>
              {t("firstRun.open")}
            </Button>
          }
        >
          <p className="flex items-center gap-2 text-normal text-fg-dim">
            <CheckCircleIcon className="size-icon text-ok" />
            {t(
              screen === "linked" ? "firstRun.linkedHint" : "firstRun.doneHint",
            )}
          </p>
        </ShortFormLayout>
      ) : start === "restore" ? (
        <ShortFormLayout header={starts} footer={skip}>
          <RestoreBackup />
        </ShortFormLayout>
      ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <FirstHostForm
            header={
              <div className="flex flex-col gap-3">
                {starts}
                <Heading
                  title={t("firstRun.hostTitle")}
                  text={t("firstRun.hostText")}
                />
                <div className="flex flex-wrap gap-2">
                  <Button onClick={openImport}>{t("firstRun.import")}</Button>
                </div>
                {has("admin.plugins.manage") && <FirstRunLine />}
              </div>
            }
            footerStart={skip}
            onSaved={(saved, connect) => {
              const host = sshHostToHost({ ...saved, status: "unknown" });
              void hosts.reload();
              if (connect) {
                finish(false);
                tabs.connectHost(host);
              } else {
                setScreen("done");
              }
            }}
          />
          {start === "link" && (
            <Suspense fallback={null}>
              <LinkServer
                onClose={() => setStart("host")}
                onLinked={() => {
                  setStart("host");
                  setScreen("linked");
                }}
              />
            </Suspense>
          )}
        </div>
      )}
    </Pane>
  );
}
