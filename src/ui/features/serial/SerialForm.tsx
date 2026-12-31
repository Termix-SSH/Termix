import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTabs, useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { PlugIcon, SyncIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { Select } from "@/components/select";
import { isElectron } from "@/lib/electron";
import {
  isBaudRate,
  MAX_BAUD_RATE,
  type SerialLineSettings,
  type SerialPortEntry,
} from "@/types/serial/settings";
import { desktopSerialDevice, listDesktopPorts } from "./desktop-serial";
import { SerialLineFields } from "./SerialLineFields";
import type { SerialDevice, SerialFailure } from "./device";
import { COMMON_SPEEDS, readRemembered, remember } from "./settings";
import { recordedDevice } from "./recorded-device";
import { pickPort, webSerialDevice, webSerialProblem } from "./web-serial";

const CUSTOM = "custom";

/** What a serial tab is opened with. Only ever kept in memory. */
export interface SerialTabData {
  device: SerialDevice;
  line: SerialLineSettings;
}

/** The ports of this computer, asked again on refresh. */
function useDesktopPorts(enabled: boolean) {
  const [ports, setPorts] = useState<SerialPortEntry[] | null>(null);
  const [error, setError] = useState<SerialFailure | null>(null);
  const refresh = useCallback(() => {
    setPorts(null);
    setError(null);
    listDesktopPorts().then(setPorts, (code: SerialFailure) => {
      setPorts([]);
      setError(code);
    });
  }, []);
  useEffect(() => {
    if (enabled) refresh();
  }, [enabled, refresh]);
  return { ports, error, refresh };
}

/** The serial choice of Quick Connect: a port, a speed, and connect. */
export function SerialForm({ protocolRow }: { protocolRow: ReactNode }) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const desktop = isElectron();
  const problem = desktop ? null : webSerialProblem();
  const { ports, error: listError, refresh } = useDesktopPorts(desktop);

  const [remembered] = useState(readRemembered);
  const [line, setLine] = useState(remembered.line);
  const [speed, setSpeed] = useState(String(remembered.line.baudRate));
  const [custom, setCustom] = useState(
    () => !COMMON_SPEEDS.some((rate) => rate === remembered.line.baudRate),
  );
  const [chosen, setChosen] = useState(remembered.path);
  const [failure, setFailure] = useState<SerialFailure | null>(null);

  // The port used last, or the first one there is.
  const path =
    ports?.find((port) => port.path === chosen)?.path ?? ports?.[0]?.path ?? "";
  const baudRate = Number(speed);
  const speedOk = isBaudRate(baudRate);
  const ready = !problem && speedOk && (!desktop || !!path);

  const change = <K extends keyof SerialLineSettings>(
    key: K,
    value: SerialLineSettings[K],
  ) => setLine((current) => ({ ...current, [key]: value }));

  const connect = async () => {
    if (!ready) return;
    setFailure(null);
    // The browser API has no 5 or 6 data bits and no software flow control.
    const settings: SerialLineSettings = desktop
      ? { ...line, baudRate }
      : {
          ...line,
          baudRate,
          dataBits: line.dataBits === 7 ? 7 : 8,
          flowControl: line.flowControl === "hardware" ? "hardware" : "none",
        };
    let device: SerialDevice;
    if (desktop) {
      device = desktopSerialDevice(path);
    } else {
      try {
        const port = await pickPort();
        if (!port) return;
        device = recordedDevice(webSerialDevice(port));
      } catch {
        setFailure("openFailed");
        return;
      }
    }
    remember({ line: settings, ...(desktop ? { path } : {}) });
    const data: SerialTabData = { device, line: settings };
    tabs.openSingletonTab("serial", {
      label: path ? path.split("/").pop() : undefined,
      data: { ...data },
    });
  };

  const onEnter = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") void connect();
  };

  return (
    <FormPage
      actions={
        <Button
          variant="primary"
          disabled={!ready}
          onClick={() => void connect()}
        >
          <PlugIcon />
          {t("connect")}
        </Button>
      }
    >
      <SectionColumns>
        <SectionCard title={t("connection")} icon={null}>
          {protocolRow}
          {problem ? (
            <ErrorLine>{t(`problem.${problem}`)}</ErrorLine>
          ) : (
            <>
              {desktop && (
                <FormRow
                  label={t("port")}
                  hint={ports?.length === 0 && !listError && t("noPorts")}
                  error={listError && t(`errors.${listError}`)}
                >
                  <div className="flex items-center gap-1">
                    <Select
                      aria-label={t("port")}
                      className="min-w-0 flex-1"
                      value={path}
                      onValueChange={setChosen}
                      disabled={!ports?.length}
                      placeholder={t(ports ? "noPort" : "loadingPorts")}
                      options={(ports ?? []).map((port) => ({
                        value: port.path,
                        label: port.name
                          ? `${port.path} (${port.name})`
                          : port.path,
                      }))}
                    />
                    <IconButton label={t("refreshPorts")} onClick={refresh}>
                      <SyncIcon />
                    </IconButton>
                  </div>
                </FormRow>
              )}
              <FormRow label={t("speed")}>
                <Select
                  value={custom ? CUSTOM : speed}
                  searchable={false}
                  onValueChange={(value) => {
                    setCustom(value === CUSTOM);
                    if (value !== CUSTOM) setSpeed(value);
                  }}
                  options={[
                    ...COMMON_SPEEDS.map((rate) => ({
                      value: String(rate),
                      label: String(rate),
                    })),
                    { value: CUSTOM, label: t("customSpeed") },
                  ]}
                />
              </FormRow>
              {custom && (
                <FormRow
                  label={t("customSpeed")}
                  error={!speedOk && t("badSpeed", { max: MAX_BAUD_RATE })}
                >
                  <Input
                    className="w-short-field"
                    inputMode="numeric"
                    value={speed}
                    onChange={(event) => setSpeed(event.target.value.trim())}
                    onKeyDown={onEnter}
                  />
                </FormRow>
              )}
              {!desktop && (
                <p className="text-small text-fg-dim">{t("pickerHint")}</p>
              )}
              {failure && <ErrorLine>{t(`errors.${failure}`)}</ErrorLine>}
              <SerialLineFields
                line={line}
                desktop={desktop}
                onChange={change}
              />
            </>
          )}
        </SectionCard>
      </SectionColumns>
    </FormPage>
  );
}
