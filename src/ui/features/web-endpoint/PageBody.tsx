import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { LinkExternalIcon } from "@/components/icons";
import type { OpenedPage } from "./api";
import { DIRECT_SANDBOX, PAGE_SANDBOX } from "./frame-messages";

/** Stands in for a page that can't be shown, with what can be done. */
export function PageStuck({
  problem,
  elsewhere,
  title,
  address,
  onRetry,
  onOpenWindow,
  onClose,
}: {
  problem: string;
  /** Where the page tried to go, outside what it may show. */
  elsewhere?: string;
  title: string;
  address: string;
  onRetry: () => void;
  onOpenWindow: () => void;
  onClose: (() => void) | false;
}) {
  const { t } = useTranslation();
  let action: React.ReactNode;
  if (elsewhere) {
    action = (
      <Button
        onClick={() => window.open(elsewhere, "_blank", "noopener,noreferrer")}
      >
        <LinkExternalIcon />
        {t("tab.openAddress", { address: new URL(elsewhere).host })}
      </Button>
    );
  } else if (problem === "mixed") {
    action = (
      <Button variant="primary" onClick={onOpenWindow}>
        <LinkExternalIcon />
        {t("tab.openWindow")}
      </Button>
    );
  }
  return (
    <ConnectionScreen
      status="error"
      host={title}
      detail={address}
      errorDetail={t(`problem.${problem}`)}
      onManualRetry={problem === "unreachable" ? onRetry : undefined}
      onClose={onClose}
      extraActions={action}
    />
  );
}

/** The page in its frame, with a loading screen over it until it is there. */
export function FramedPage({
  frame,
  opened,
  path,
  load,
  loaded,
  title,
  address,
  onLoad,
}: {
  frame: React.RefObject<HTMLIFrameElement | null>;
  opened: OpenedPage;
  path: string;
  load: number;
  loaded: boolean;
  title: string;
  address: string;
  onLoad: () => void;
}) {
  const { t } = useTranslation();
  const direct = opened.mode !== "page";
  const source =
    opened.mode === "page"
      ? opened.url + path
      : opened.mode === "direct"
        ? opened.url
        : "about:blank";
  return (
    <>
      {!loaded && (
        <ConnectionScreen
          overlay
          status="connecting"
          host={title}
          message={t("tab.loading")}
          detail={address}
          onClose={false}
        />
      )}
      <iframe
        key={load}
        ref={(element) => {
          frame.current = element;
          if (!element || element.src) return;
          // Set before the first request, so no cookie goes along where the
          // browser can do that.
          if (direct && "credentialless" in element)
            element.credentialless = true;
          element.src = source;
        }}
        title={title}
        sandbox={direct ? DIRECT_SANDBOX : PAGE_SANDBOX}
        allow="fullscreen"
        referrerPolicy="no-referrer"
        className="block h-full w-full"
        onLoad={onLoad}
      />
    </>
  );
}
