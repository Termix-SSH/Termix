import { useCallback, useEffect, useRef, useState } from "react";
import { usePermission, useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { ErrorLine, FormRow } from "@/components/form-row";
import { SyncIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { docsUrl } from "@/lib/docs";
import {
  DocsLinkAction,
  type HostEditorForm,
  type HostEditorSetField,
} from "./host-editor-shared";
import {
  DEFAULT_PORT,
  protocolLabel,
  type MoonlightTransport,
} from "./host-remote";
import {
  addMoonlightPc,
  getMoonlightPairing,
  getMoonlightStatus,
  listMoonlightApps,
  listMoonlightPcs,
  moonlightErrorText,
  moonlightOrigin,
  startMoonlightPairing,
  type MoonlightPc,
  type MoonlightPcApp,
} from "./moonlight-api";

const PAIR_POLL_MS = 2000;

type Pairing =
  | { status: "idle" }
  | { status: "waiting"; pin: string }
  | { status: "failed"; message: string };

const IDLE: Pairing = { status: "idle" };

/** Pick the PC, pair it once, then pick the app. */
export function HostEditorMoonlightTab({
  basic = true,
  form,
  setField,
  address,
  connectionOrigin,
}: {
  /** False to leave out the connection card shown elsewhere. */
  basic?: boolean;
  form: HostEditorForm;
  setField: HostEditorSetField;
  /** The host's own address, for adding it as a PC. */
  address: string;
  connectionOrigin?: "local" | "remote" | null;
}) {
  const { t } = useTranslation();
  const canSetUp = usePermission("moonlight");
  // Null until the server answered.
  const [pcs, setPcs] = useState<MoonlightPc[] | null>(null);
  const [apps, setApps] = useState<MoonlightPcApp[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState<Pairing>(IDLE);
  const mounted = useRef(true);
  // Bumped when another PC is picked, so an older pairing stops asking.
  const pairRun = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pairRun.current += 1;
    };
  }, []);

  const refresh = useCallback(async () => {
    setBusy(true);
    setNotice(null);
    try {
      const origin = await moonlightOrigin(connectionOrigin);
      const status = await getMoonlightStatus(origin);
      if (!status.reachable) throw status;
      const list = await listMoonlightPcs(origin);
      if (mounted.current) setPcs(list);
    } catch (error) {
      if (!mounted.current) return;
      setPcs(null);
      setNotice(moonlightErrorText(t, error));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [connectionOrigin, t]);

  useEffect(() => {
    if (basic) void refresh();
  }, [basic, refresh]);

  const selected = pcs?.find((pc) => pc.id === form.moonlightHostId);
  const pairedId = selected?.paired ? selected.id : undefined;

  useEffect(() => {
    setApps([]);
    if (!pairedId) return;
    let stale = false;
    void moonlightOrigin(connectionOrigin)
      .then((origin) => listMoonlightApps(origin, pairedId))
      .then((list) => {
        if (!stale) setApps(list);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [pairedId, connectionOrigin]);

  if (!basic) return null;

  const pick = (id: number) => {
    pairRun.current += 1;
    setPairing(IDLE);
    setField("moonlightHostId", id);
    // App ids belong to one PC.
    setField("moonlightAppId", 0);
  };

  const add = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const origin = await moonlightOrigin(connectionOrigin);
      const pc = await addMoonlightPc(origin, address, form.moonlightPort);
      if (!mounted.current) return;
      pick(pc.id);
      await refresh();
    } catch (error) {
      if (!mounted.current) return;
      setNotice(moonlightErrorText(t, error));
      setBusy(false);
    }
  };

  const pair = async (id: number) => {
    const run = ++pairRun.current;
    const stale = () => run !== pairRun.current;
    setPairing(IDLE);
    try {
      const origin = await moonlightOrigin(connectionOrigin);
      const job = await startMoonlightPairing(origin, id);
      if (stale()) return;
      setPairing({ status: "waiting", pin: job.pin });
      let state: Awaited<ReturnType<typeof getMoonlightPairing>>;
      do {
        await new Promise((done) => setTimeout(done, PAIR_POLL_MS));
        if (stale()) return;
        state = await getMoonlightPairing(origin, job.id);
        if (stale()) return;
      } while (state === "waiting");
      if (state === "paired") {
        setPairing(IDLE);
        await refresh();
        return;
      }
      setPairing({
        status: "failed",
        message: t(
          state === "expired"
            ? "hosts.moonlight.pairExpired"
            : "hosts.moonlight.pairFailed",
        ),
      });
    } catch (error) {
      if (stale()) return;
      setPairing({ status: "failed", message: moonlightErrorText(t, error) });
    }
  };

  const pcLabel = (pc: MoonlightPc) => {
    const name = pc.name || pc.address;
    if (pc.online && pc.paired) return name;
    return t("hosts.moonlight.pcLabel", {
      name,
      state: t(
        pc.online ? "hosts.moonlight.notPaired" : "hosts.moonlight.offline",
      ),
    });
  };

  const known = pcs?.some(
    (pc) => pc.address === address && (pc.port ?? 0) === form.moonlightPort,
  );
  const canAdd = canSetUp && !!address && !!pcs && !known && !selected;

  return (
    <SectionCard
      title={protocolLabel("moonlight")}
      icon={null}
      action={
        <DocsLinkAction
          href={docsUrl("remoteDesktop")}
          label={t("hosts.docsLink")}
        />
      }
    >
      <FormRow
        label={t("hosts.moonlight.pc")}
        htmlFor="moonlight-pc"
        hint={t("hosts.moonlight.pcDesc")}
        error={notice ?? undefined}
      >
        <div className="flex items-center gap-2">
          <Select
            id="moonlight-pc"
            value={String(form.moonlightHostId || "")}
            onChange={(e) => pick(Number(e.target.value))}
          >
            <option value="">{t("hosts.moonlight.choosePc")}</option>
            {!!form.moonlightHostId && !selected && (
              <option value={form.moonlightHostId}>
                {t("hosts.moonlight.savedPc", { id: form.moonlightHostId })}
              </option>
            )}
            {pcs?.map((pc) => (
              <option key={pc.id} value={pc.id}>
                {pcLabel(pc)}
              </option>
            ))}
          </Select>
          <IconButton
            label={t("hosts.moonlight.refresh")}
            disabled={busy}
            onClick={() => void refresh()}
          >
            <SyncIcon />
          </IconButton>
        </div>
      </FormRow>

      {canAdd && (
        <FormRow
          label={t("hosts.moonlight.newPc")}
          hint={t("hosts.moonlight.addPcDesc", {
            address,
            port: form.moonlightPort,
          })}
        >
          <div>
            <Button disabled={busy} onClick={() => void add()}>
              {t("hosts.moonlight.addPc")}
            </Button>
          </div>
        </FormRow>
      )}

      {selected && !selected.paired && (
        <FormRow
          label={t("hosts.moonlight.pairLabel")}
          hint={
            !canSetUp
              ? undefined
              : pairing.status === "waiting"
                ? t("hosts.moonlight.pinDesc")
                : t("hosts.moonlight.pairDesc")
          }
        >
          {!canSetUp ? (
            <p className="text-normal text-fg-dim">
              {t("hosts.moonlight.noSetUpAccess")}
            </p>
          ) : pairing.status === "waiting" ? (
            <p role="status" className="text-normal text-fg">
              {t("hosts.moonlight.pinTitle", { pin: pairing.pin })}
            </p>
          ) : (
            <div className="flex flex-col items-start gap-1">
              <Button onClick={() => void pair(selected.id)}>
                {t("hosts.moonlight.pair")}
              </Button>
              {pairing.status === "failed" && (
                <ErrorLine>{pairing.message}</ErrorLine>
              )}
            </div>
          )}
        </FormRow>
      )}

      {pairedId && (
        <FormRow label={t("hosts.moonlight.app")}>
          <Select
            value={String(form.moonlightAppId || "")}
            onChange={(e) => setField("moonlightAppId", Number(e.target.value))}
          >
            <option value="">{t("hosts.moonlight.firstApp")}</option>
            {!!form.moonlightAppId &&
              !apps.some((app) => app.id === form.moonlightAppId) && (
                <option value={form.moonlightAppId}>
                  {t("hosts.moonlight.savedApp", { id: form.moonlightAppId })}
                </option>
              )}
            {apps.map((app) => (
              <option key={app.id} value={app.id}>
                {app.title}
              </option>
            ))}
          </Select>
        </FormRow>
      )}

      <AdvancedBlock>
        <FormRow
          label={t("hosts.moonlight.bitrate")}
          hint={t("hosts.moonlight.bitrateDesc")}
        >
          <Input
            type="number"
            min={0}
            className="w-short-field"
            value={form.moonlightBitrate}
            onChange={(e) =>
              setField("moonlightBitrate", Number(e.target.value))
            }
          />
        </FormRow>
        <FormRow
          label={t("hosts.moonlight.fps")}
          hint={t("hosts.moonlight.fpsDesc")}
        >
          <Input
            type="number"
            min={0}
            className="w-short-field"
            value={form.moonlightFps}
            onChange={(e) => setField("moonlightFps", Number(e.target.value))}
          />
        </FormRow>
        <FormRow
          label={t("hosts.moonlight.transport")}
          hint={t("hosts.moonlight.transportDesc")}
        >
          <Select
            value={form.moonlightTransport}
            onChange={(e) =>
              setField(
                "moonlightTransport",
                e.target.value as MoonlightTransport,
              )
            }
          >
            <option value="auto">{t("hosts.moonlight.transportAuto")}</option>
            <option value="webrtc">
              {t("hosts.moonlight.transportWebrtc")}
            </option>
            <option value="websocket">
              {t("hosts.moonlight.transportWebsocket")}
            </option>
          </Select>
        </FormRow>
        <FormRow
          label={t("settings.host.moonlightPort.label")}
          hint={t("hosts.moonlight.portDesc")}
        >
          <Input
            type="number"
            className="w-short-field"
            placeholder={String(DEFAULT_PORT.moonlight)}
            value={form.moonlightPort}
            onChange={(e) => setField("moonlightPort", Number(e.target.value))}
          />
        </FormRow>
      </AdvancedBlock>
    </SectionCard>
  );
}
