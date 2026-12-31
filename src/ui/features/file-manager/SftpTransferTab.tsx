import { mirrored } from "@/i18n/direction";
import { readLocalJson } from "@/lib/local-storage";
import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useHosts, useTranslation } from "@/app-api";
import { hostToSSHHost } from "@/lib/host-to-ssh-host";
import { shareAllows } from "@/hosts/editor/host-permissions";
import { ButtonGroup } from "@/components/button";
import { ActionRow } from "@/components/pane";
import { useIsMobile } from "@/hooks/use-mobile";
import { addTransferRecent } from "./api/transfer-api";
import { NameConflictDialog } from "./components/NameConflictDialog";
import type { FilesPaneLink, FilesPaneState } from "./file-manager-types";
import { canBrowseFiles } from "./host-settings";
import type { FileItem, SSHHost } from "./host-types";
import { isLocalFileBrowserAvailable } from "./lib/local-files";
import type { ConflictChoice, NameConflict } from "./lib/name-conflicts";
import {
  canMove,
  copyBetweenPanes,
  parseSourceValue,
  sourceValue,
  transferRoute,
  type PaneEnd,
  type SideId,
  type SideSource,
} from "./lib/pane-transfer";
import { paneCopyApi } from "./lib/pane-copy-api";
import { TransferSide } from "./TransferSide";

const FolderSync = lazy(() => import("./sync/FolderSync"));

const SIDES_STORAGE_KEY = "termix:sftp:sides";
const OTHER: Record<SideId, SideId> = { left: "right", right: "left" };

type Sources = Record<SideId, SideSource | null>;

function readSides(): Sources {
  const saved = readLocalJson(SIDES_STORAGE_KEY) as Record<
    SideId,
    unknown
  > | null;
  return {
    left: parseSourceValue(String(saved?.left ?? "")),
    right: parseSourceValue(String(saved?.right ?? "")),
  };
}

interface LocalState {
  path: string | null;
  selected: string[];
}

/**
 * Two sides next to each other, each showing a host's files or this
 * computer's, with copy and move between them. Copies run as jobs in the
 * bottom bar. On a phone one side shows at a time.
 */
export function SftpTransferTab() {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const localAvailable = isLocalFileBrowserAvailable();
  const { hosts: records } = useHosts();
  const hosts = useMemo(
    () =>
      records
        .filter((record) => canBrowseFiles(record))
        .map((record) => hostToSSHHost(record as never) as SSHHost),
    [records],
  );
  const [sources, setSources] = useState<Sources>(readSides);
  const [shown, setShown] = useState<SideId>("left");
  const [panes, setPanes] = useState<Record<SideId, FilesPaneState | null>>({
    left: null,
    right: null,
  });
  const [local, setLocal] = useState<LocalState>({ path: null, selected: [] });
  const [localRefresh, setLocalRefresh] = useState(0);
  const [conflict, setConflict] = useState<NameConflict | null>(null);
  /** The host's side while folder sync is open. */
  const [syncWith, setSyncWith] = useState<{
    host: { sessionId: string; hostId: number; name: string };
    localPath: string;
    remotePath: string;
  } | null>(null);
  const answer = useRef<((choice: ConflictChoice | null) => void) | null>(null);
  const planning = useRef(false);

  // A saved side whose host is gone, or this computer on the web, is dropped.
  const valid = useCallback(
    (source: SideSource | null): SideSource | null => {
      if (!source) return null;
      if (source.kind === "local") return localAvailable ? source : null;
      return hosts.some((host) => Number(host.id) === source.hostId)
        ? source
        : null;
    },
    [hosts, localAvailable],
  );
  const sides: Sources = useMemo(
    () => ({ left: valid(sources.left), right: valid(sources.right) }),
    [sources, valid],
  );

  const pick = (side: SideId, source: SideSource) => {
    setPanes((current) => ({ ...current, [side]: null }));
    if (source.kind === "local") setLocal({ path: null, selected: [] });
    setSources((current) => {
      const next = { ...current, [side]: source };
      localStorage.setItem(
        SIDES_STORAGE_KEY,
        JSON.stringify({
          left: sourceValue(next.left),
          right: sourceValue(next.right),
        }),
      );
      return next;
    });
  };

  const end = (side: SideId): PaneEnd => {
    const source = sides[side];
    if (source?.kind === "local") return { kind: "local", path: local.path };
    const pane = panes[side];
    if (source?.kind === "host" && pane && pane.hostId === source.hostId) {
      return {
        kind: "host",
        hostId: pane.hostId,
        sessionId: pane.sessionId,
        path: pane.path,
      };
    }
    return { kind: "none" };
  };

  const nameOf = (side: SideId): string => {
    const source = sides[side];
    if (!source) return t(`sftpTransfer.side.${mirrored(side)}`);
    if (source.kind === "local") return t("sftpTransfer.thisComputer");
    const host = hosts.find((item) => Number(item.id) === source.hostId);
    return host
      ? host.name || host.ip
      : t(`sftpTransfer.side.${mirrored(side)}`);
  };

  const ask = (next: NameConflict) =>
    new Promise<ConflictChoice | null>((resolve) => {
      answer.current = resolve;
      setConflict(next);
    });

  const refreshHost = (hostId: number, path: string) =>
    window.dispatchEvent(
      new CustomEvent("file-manager:refresh", { detail: { hostId, path } }),
    );

  /** Sends items from one side to the other side's folder (or `dir`). */
  /** Copies from one host pane to the other, or within one host. */
  const copyHostToHost = async (
    source: PaneEnd & { kind: "host" },
    target: PaneEnd & { kind: "host" },
    items: FileItem[],
    move: boolean,
    dir: string | undefined,
  ) => {
    const route = transferRoute(source, target);
    if (planning.current) {
      toast.info(t("fileManager.conflictBusy"));
      return;
    }
    planning.current = true;
    try {
      const result = await copyBetweenPanes(paneCopyApi, {
        from: { sessionId: source.sessionId! },
        to: { sessionId: target.sessionId!, dir: dir ?? target.path },
        items,
        move: move && canMove(route),
        ask,
        onPlanned: () => {
          planning.current = false;
        },
      });
      if (result === "inside-source") {
        toast.error(t("sftpTransfer.destinationInsideSource"));
      } else if (result === "type-mismatch") {
        toast.error(t("fileManager.conflictTypeMismatch"));
      } else if (result === "failed" && route === "same-host") {
        toast.error(t("sftpTransfer.actionFailed"));
      }
      const wrote = result === "done" || result === "partial";
      if (route === "between-hosts" && wrote && dir === undefined) {
        void addTransferRecent(
          source.hostId,
          target.hostId,
          target.path,
          target.path,
        ).catch(() => undefined);
      }
      if (wrote || result === "failed") {
        refreshHost(target.hostId, dir ?? target.path);
        if (move) refreshHost(source.hostId, source.path);
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("transfer.transferError"),
      );
    } finally {
      planning.current = false;
    }
  };

  const transfer = async (
    from: SideId,
    items: FileItem[],
    move: boolean,
    dir?: string,
  ) => {
    const to = OTHER[from];
    const source = end(from);
    const target = end(to);
    const route = transferRoute(source, target);
    if (route === "none" || items.length === 0) return;
    const paths = items.map((item) => item.path);
    // Between this computer and a host, the host's pane does the work.
    if (route === "upload" && target.kind === "host") {
      panes[to]?.uploadLocal(
        paths,
        dir ? { name: dir, path: dir, type: "directory" } : undefined,
      );
    } else if (route === "download" && target.kind === "local" && target.path) {
      panes[from]?.downloadToLocal(paths, dir ?? target.path);
    } else if (source.kind === "host" && target.kind === "host") {
      await copyHostToHost(source, target, items, move, dir);
    }
  };

  const selection = (side: SideId): FileItem[] => {
    const source = sides[side];
    if (source?.kind === "local") {
      return local.selected.map((path) => ({
        name: path.split(/[\\/]/).filter(Boolean).pop() ?? path,
        path,
        type: "file",
      }));
    }
    return panes[side]?.selected ?? [];
  };

  const links = useLinks(
    setPanes,
    (side, files, folder) => {
      const from = OTHER[side];
      if (end(from).kind !== "host") return;
      void transfer(from, files, false, folder?.path);
    },
    () => setLocalRefresh((value) => value + 1),
  );
  // Drops and menus read the latest state through this ref.
  const latest = useRef({ transfer, nameOf });
  latest.current = { transfer, nameOf };

  /** Folder sync needs this computer here and a connected SSH host there. */
  const openSync = (side: SideId): (() => void) | undefined => {
    const here = end(side);
    const there = end(OTHER[side]);
    if (here.kind !== "local" || !here.path) return undefined;
    if (there.kind !== "host" || !there.sessionId) return undefined;
    const record = hosts.find((host) => Number(host.id) === there.hostId);
    if (!record || !shareAllows(record, "view")) return undefined;
    // It is "." until the host said where it is.
    if (there.path === ".") return undefined;
    const { path: localPath } = here;
    const { sessionId, hostId, path: remotePath } = there;
    const name = nameOf(OTHER[side]);
    return () =>
      setSyncWith({
        host: { sessionId, hostId, name },
        localPath,
        remotePath,
      });
  };

  const renderSide = (side: SideId) => {
    const other = OTHER[side];
    const route = transferRoute(end(side), end(other));
    const items = selection(side);
    const otherPane = panes[other];
    return (
      <TransferSide
        key={side}
        side={side}
        hosts={hosts}
        source={sides[side]}
        onSource={(source) => pick(side, source)}
        localAvailable={localAvailable}
        localChoice={sides[other]?.kind !== "local"}
        peerName={nameOf(other)}
        sendCount={route === "none" ? 0 : items.length}
        canMove={canMove(route)}
        onSend={(move) => void transfer(side, items, move)}
        onSync={openSync(side)}
        link={{
          ...links[side],
          peerName: route === "none" ? undefined : nameOf(other),
          onSend: (files, move) =>
            void latest.current.transfer(side, files, move),
        }}
        local={{
          refreshToken: localRefresh,
          onPath: (path) => setLocal((current) => ({ ...current, path })),
          onSelection: (paths) =>
            setLocal((current) => ({ ...current, selected: paths })),
          onRemoteDrop: (paths, dir) => otherPane?.downloadToLocal(paths, dir),
          onUpload:
            otherPane?.sessionId && route === "upload"
              ? (paths) => otherPane.uploadLocal(paths)
              : undefined,
        }}
        hidden={mobile && shown !== side}
        edge={mobile ? "top" : side === "right" ? "start" : "none"}
      />
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {mobile && (
        <ActionRow>
          <ButtonGroup<SideId>
            label={t("sftpTransfer.showSide")}
            value={shown}
            onChange={setShown}
            className="min-w-0"
            items={(["left", "right"] as SideId[]).map((side) => ({
              value: side,
              label: nameOf(side),
            }))}
          />
        </ActionRow>
      )}
      <div
        className={
          mobile
            ? "flex min-h-0 flex-1 flex-col"
            : "grid min-h-0 flex-1 grid-cols-2"
        }
      >
        {renderSide("left")}
        {renderSide("right")}
      </div>
      {syncWith && (
        <Suspense fallback={null}>
          <FolderSync
            {...syncWith}
            onClose={() => setSyncWith(null)}
            onFinished={(setup) => {
              if (setup.direction === "toComputer") {
                setLocalRefresh((value) => value + 1);
              } else refreshHost(syncWith.host.hostId, setup.remotePath);
            }}
          />
        </Suspense>
      )}
      {conflict && (
        <NameConflictDialog
          key={`${conflict.name}:${conflict.remaining}`}
          conflict={conflict}
          onResolve={(choice) => {
            const resolve = answer.current;
            answer.current = null;
            setConflict(null);
            resolve?.(choice);
          }}
        />
      )}
    </div>
  );
}

/** One stable link per side, so the Files views don't report in a loop. */
function useLinks(
  setPanes: React.Dispatch<
    React.SetStateAction<Record<SideId, FilesPaneState | null>>
  >,
  onDrop: (side: SideId, files: FileItem[], folder?: FileItem) => void,
  onLocalChanged: () => void,
): Record<SideId, FilesPaneLink> {
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const changed = useRef(onLocalChanged);
  changed.current = onLocalChanged;
  return useMemo(() => {
    const make = (side: SideId): FilesPaneLink => ({
      onState: (state) =>
        setPanes((current) => ({ ...current, [side]: state })),
      onDropFromPane: (_sessionId, files, folder) =>
        drop.current(side, files, folder),
      // Downloads into this computer's side show up there when they end.
      onLocalChanged: () => changed.current(),
    });
    return { left: make("left"), right: make("right") };
  }, [setPanes]);
}
