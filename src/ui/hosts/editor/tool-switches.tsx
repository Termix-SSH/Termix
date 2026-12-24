import { patchFeatureSettings } from "@/lib/feature-settings";
import { ToolsIcon } from "@/components/icons";

import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/checkbox";
import { SectionCard } from "@/components/section-card";
import { DefaultsOnly, HostDefaultBadge } from "@/lib/host-defaults-context";
import type { HostFormState } from "./use-host-form";
import { toolOn } from "@/hosts/editor/use-tool-switches";

/** One tool a host can have on or off, kept in its feature's host settings. */
export interface ToolSwitch {
  pluginId: string;
  key: string;
  label: string;
  defaultOn: boolean;
}

function setTool(state: HostFormState, tool: ToolSwitch, on: boolean) {
  state.updateForm(patchFeatureSettings(tool.pluginId, { [tool.key]: on }));
}

/** Tools on this host: one checkbox per tool. */
export function ToolsSection({
  state,
  tools,
}: {
  state: HostFormState;
  tools: ToolSwitch[];
}) {
  const { t } = useTranslation();
  if (tools.length === 0) return null;
  return (
    <SectionCard title={t("hostEditor.toolsOnHost")} icon={<ToolsIcon />}>
      <div
        role="group"
        aria-label={t("hostEditor.toolsOnHost")}
        className="flex flex-col gap-2"
      >
        {tools.map((tool) => {
          const settingKey = `${tool.pluginId}.${tool.key}`;
          return (
            <DefaultsOnly key={settingKey} settingKey={settingKey}>
              <label className="flex min-h-control items-center gap-2 text-normal text-fg pointer-coarse:min-h-touch">
                <Checkbox
                  checked={toolOn(state, tool)}
                  onCheckedChange={(checked) =>
                    setTool(state, tool, checked === true)
                  }
                />
                <span>{tool.label}</span>
                <HostDefaultBadge settingKey={settingKey} />
              </label>
            </DefaultsOnly>
          );
        })}
      </div>
    </SectionCard>
  );
}
