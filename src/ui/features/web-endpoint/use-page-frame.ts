import { useCallback, useEffect, useRef, useState } from "react";
import { readPageMessage, walked, type PageProblem } from "./frame-messages";

export interface FrameProblem {
  problem: PageProblem;
  url?: string;
}

/** Which path the frame shows, where it has been and what it reported. */
export function useFramePath() {
  // A new address or number loads the frame again. The frame is replaced, so
  // the browser's own history stays out of it.
  const [shown, setShown] = useState({ path: "/", load: 0 });
  const [trail, setTrail] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<FrameProblem | null>(null);
  // The next page that says it is ready stands for the one asked for.
  const asked = useRef(false);

  const load = useCallback((path: string) => {
    asked.current = true;
    setProblem(null);
    setLoaded(false);
    setShown((now) => ({ path, load: now.load + 1 }));
  }, []);

  const show = useCallback(
    (path: string, fresh: boolean) => {
      if (fresh) setTrail([path]);
      load(path);
    },
    [load],
  );

  /** The page moved, by itself or to the one asked for. */
  const moved = useCallback((path: string, ready: boolean) => {
    const replaces = ready && asked.current;
    asked.current = false;
    setTrail((now) =>
      replaces ? [...now.slice(0, -1), path] : walked(now, path),
    );
  }, []);

  const back = () => {
    const next = trail.slice(0, -1);
    setTrail(next);
    load(next.at(-1) ?? "/");
  };

  return {
    shown,
    here: trail.at(-1) ?? shown.path,
    canBack: trail.length > 1,
    loaded,
    setLoaded,
    problem,
    setProblem,
    load,
    show,
    moved,
    back,
  };
}

interface PageEvents {
  frame: React.RefObject<HTMLIFrameElement | null>;
  path: ReturnType<typeof useFramePath>;
  onBlocked: () => void;
  onExpired: () => void;
  onLogin: () => void;
  onReady: () => void;
}

/** Acts on what the script in a proxied page says. */
export function usePageMessages(active: boolean, events: PageEvents) {
  const latest = useRef(events);
  latest.current = events;

  useEffect(() => {
    if (!active) return;
    const onMessage = (event: MessageEvent) => {
      const { frame, path, onBlocked, onExpired, onLogin, onReady } =
        latest.current;
      const message = readPageMessage(event, frame.current?.contentWindow);
      if (!message) return;
      if (message.type === "open") {
        // Only for a click. The page can't open windows on its own.
        if (navigator.userActivation?.isActive !== false) {
          window.open(message.url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      if (message.type === "blocked") return onBlocked();
      path.setLoaded(true);
      if (message.type === "problem") {
        // Idle for long, or signed out and in again.
        if (message.problem === "expired") onExpired();
        else if (message.problem === "login") onLogin();
        else path.setProblem(message);
        return;
      }
      if (message.type === "ready") {
        onReady();
        path.setProblem(null);
      }
      path.moved(message.path, message.type === "ready");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [active]);
}
