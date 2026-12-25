import { useState } from "react";
import { useHosts, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Card } from "@/components/card";
import { FormPage } from "@/components/form-page";
import { PlayIcon } from "@/components/icons";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { kit } from "@/components/kit-looks";
import { HostPicker } from "@/components/host-picker";
import type { Snippet } from "./types";

const NAMES_SHOWN = 8;

/** Pick hosts, read what will run where, then start one run on all of them. */
export function RunOnHostsForm({
  snippet,
  initialHostIds,
  onCancel,
  onStart,
}: {
  snippet: Snippet;
  initialHostIds: number[];
  onCancel: () => void;
  onStart: (hostIds: number[]) => void;
}) {
  const { t } = useTranslation();
  const { hosts } = useHosts();
  const [hostIds, setHostIds] = useState<number[]>(initialHostIds);
  const names = hosts
    .filter((host) => hostIds.includes(Number(host.id)))
    .map((host) => host.name || host.ip)
    .sort((a, b) => a.localeCompare(b));
  const more = names.length - NAMES_SHOWN;

  return (
    <FormPage
      title={t("runOnHostsTitle", { name: snippet.name })}
      subPage
      onCancel={onCancel}
      actions={
        <Button
          variant="primary"
          disabled={hostIds.length === 0}
          onClick={() => onStart(hostIds)}
        >
          <PlayIcon />
          {t("runOnHostsStart", { count: hostIds.length })}
        </Button>
      }
      end={
        <Button variant="ghost" onClick={onCancel}>
          {t("cancel")}
        </Button>
      }
    >
      <SectionColumns
        side={
          <Card title={t("summary.title")}>
            <div className="flex flex-col gap-2 text-normal">
              <span className="text-fg-dim">{t("summary.runs")}</span>
              <pre
                tabIndex={0}
                translate="no"
                className={`max-h-list overflow-auto whitespace-pre-wrap break-all rounded-card p-2 font-mono text-small text-fg ${kit.content} ${kit.lineBox}`}
              >
                {snippet.content}
              </pre>
              <span className="text-fg-dim">
                {t("summary.on", { count: names.length })}
              </span>
              {names.length === 0 ? (
                <span className="text-fg-dim">{t("summary.none")}</span>
              ) : (
                <span className="text-fg">
                  {names.slice(0, NAMES_SHOWN).join(" | ")}
                  {more > 0 && (
                    <span className="text-fg-dim">
                      {" "}
                      {t("summary.more", { count: more })}
                    </span>
                  )}
                </span>
              )}
              <span className="text-small text-fg-dim">
                {t("runOnHostsHint")}
              </span>
            </div>
          </Card>
        }
      >
        <SectionCard title={t("runs.hosts")}>
          <HostPicker
            label={t("runs.hosts")}
            value={hostIds}
            onChange={setHostIds}
          />
        </SectionCard>
      </SectionColumns>
    </FormPage>
  );
}
