import type { ComponentType } from "react";
import { useTranslation, type HostEditorSectionProps } from "@/app-api";
import { SectionCard } from "@/components/section-card";
import { isElectron } from "@/lib/electron";
import { HostFeatureFields } from "@/settings/HostPluginSections";
import { HostEditorMoonlightTab } from "./HostEditorMoonlightTab";
import { HostEditorRdpTab } from "./HostEditorRdpTab";
import { HostEditorRustdeskTab } from "./HostEditorRustdeskTab";
import { HostEditorTelnetTab } from "./HostEditorTelnetTab";
import { HostEditorVncTab } from "./HostEditorVncTab";
import { HostToolbarCard } from "./HostToolbarCard";
import type { HostEditorTabProps } from "./host-editor-shared";
import type { Protocol } from "./host-remote";
import { remoteDesktopForm } from "./remote-form";

function SectionNotes() {
  const { t } = useTranslation();
  return (
    <SectionCard title={t("hosts.remoteDesktopNotes")} icon={null}>
      <div className="flex flex-col gap-2 text-small text-fg-dim">
        <p>{t("hosts.userDefaultsNote")}</p>
        {isElectron() && <p>{t("hosts.connectionOriginNote")}</p>}
      </div>
    </SectionCard>
  );
}

// Unset means everything is shown.
function isAdvanced(props: HostEditorSectionProps): boolean {
  return props.advanced !== false;
}

// Core's host editor shows the connection and login cards on their own.
function isBasic(props: HostEditorSectionProps): boolean {
  return (props as { part?: string }).part !== "rest";
}

type EditorTab = ComponentType<HostEditorTabProps>;

function remoteSection(Tab: EditorTab) {
  return function RemoteSection(props: HostEditorSectionProps) {
    const { form, setField, setGuacField } = remoteDesktopForm(props);
    return (
      <>
        <Tab
          advanced={isAdvanced(props)}
          basic={isBasic(props)}
          form={form}
          setField={setField}
          setGuacField={setGuacField}
          credentials={props.credentials as never}
        />
        {isAdvanced(props) && (
          <HostToolbarCard form={form} setField={setField} />
        )}
        {isAdvanced(props) && <SectionNotes />}
      </>
    );
  };
}

const RdpSection = remoteSection(HostEditorRdpTab);
const VncSection = remoteSection(HostEditorVncTab);
const ArdSection = remoteSection((props) => (
  <HostEditorVncTab {...props} variant="ard" />
));
const TelnetSection = remoteSection(HostEditorTelnetTab);
const RustdeskSection = remoteSection(HostEditorRustdeskTab);

function MoonlightSection(props: HostEditorSectionProps) {
  const { form, setField } = remoteDesktopForm(props);
  const host = props.form as {
    ip?: string;
    connectionOrigin?: "local" | "remote" | null;
  };
  return (
    <>
      <HostEditorMoonlightTab
        basic={isBasic(props)}
        form={form}
        setField={setField}
        address={String(host?.ip ?? "").trim()}
        connectionOrigin={host?.connectionOrigin}
      />
      {isAdvanced(props) && (
        <HostToolbarCard form={form} setField={setField} buttons={false} />
      )}
    </>
  );
}

/**
 * The defaults editor's remote desktop section: the display settings and the
 * toolbar, which every host follows unless its own display settings say
 * otherwise. A host edits these in its protocol tabs instead.
 */
export function DisplayDefaultsSection(props: HostEditorSectionProps) {
  const { t } = useTranslation();
  const { form, setField } = remoteDesktopForm(props);
  return (
    <>
      <SectionCard title={t("settings.host.displayGroup")} icon={null}>
        <HostFeatureFields form={props.form} updateForm={props.updateForm} />
      </SectionCard>
      <HostToolbarCard form={form} setField={setField} />
    </>
  );
}

/** The host editor sections, one per protocol. */
export const SECTIONS: Record<
  Protocol,
  ComponentType<HostEditorSectionProps>
> = {
  rdp: RdpSection,
  vnc: VncSection,
  ard: ArdSection,
  rustdesk: RustdeskSection,
  moonlight: MoonlightSection,
  telnet: TelnetSection,
};
