import { useCallback, useEffect, useRef, useState } from "react";
import type { PluginHostRecord } from "@/app-api";
import type { WebEndpoint } from "../../../backend/features/web-endpoint/config";
import {
  launchPage,
  type OpenedPage,
  type PageCertificate,
  type PageError,
} from "./api";
import type { TunnelPage } from "./pages";

export interface FailedSession {
  status: "failed";
  code?: string;
  message: string;
  requestTab?: string | null;
  verify?: boolean;
  certificate?: PageCertificate;
}

type Session =
  | { status: "connecting" }
  | FailedSession
  | { status: "open"; opened: OpenedPage };

export type Launch = (options?: {
  trust?: string;
  path?: string;
}) => Promise<void>;

function failedSession(error: unknown): FailedSession {
  const { code, message, requestTab, requestKind, certificate } =
    error as PageError;
  const access = code === "access-required" || code === "access-denied";
  return {
    status: "failed",
    code,
    message,
    requestTab: access ? requestTab : null,
    verify: requestKind === "verify",
    certificate,
  };
}

/** Opens a page through the server, and again when its address changes. */
export function usePageSession(
  host: PluginHostRecord,
  page: WebEndpoint,
  tunnel: TunnelPage | undefined,
  /** Shows a path once the page is open; `fresh` forgets where it has been. */
  show: (path: string, fresh: boolean) => void,
  onLaunch: () => void,
) {
  const [session, setSession] = useState<Session>({ status: "connecting" });
  const run = useRef(0);
  const after = useRef({ show, onLaunch });
  after.current = { show, onLaunch };

  const launch = useCallback<Launch>(
    async (options = {}) => {
      const current = ++run.current;
      setSession({ status: "connecting" });
      after.current.onLaunch();
      try {
        const opened = await launchPage(
          host,
          page.id,
          options.trust,
          tunnel?.scheme,
        );
        if (current !== run.current) return;
        const start = opened.mode === "page" ? opened.start : "/";
        after.current.show(options.path ?? start, !options.path);
        setSession({ status: "open", opened });
      } catch (error) {
        if (current === run.current) setSession(failedSession(error));
      }
    },
    [host, page.id, tunnel?.scheme],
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

  return { session, setSession, launch, launchRef };
}
