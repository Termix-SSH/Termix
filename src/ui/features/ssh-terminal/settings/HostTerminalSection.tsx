import type { HostEditorSectionProps } from "@/app-api";
import { HostFeatureFields } from "@/settings/HostPluginSections";
import { HostCloudflareTunnelSettings } from "./HostCloudflareTunnelSettings";
import { HostTerminalSettings } from "./HostTerminalSettings";

/** The host editor's Terminal tab: switches, the toolbar, the panel bar, then the look. Simple shows the switches and the look. */
export function HostTerminalSection(props: HostEditorSectionProps) {
  const { form, setField, updateForm, host } = props;
  // Unset means everything is shown.
  const advanced = props.advanced !== false;
  return (
    <>
      <HostFeatureFields form={form} updateForm={updateForm} />
      {advanced && (
        <>
          <HostCloudflareTunnelSettings
            form={form}
            updateForm={updateForm}
            host={host}
          />
        </>
      )}
      <HostTerminalSettings
        form={form}
        setField={setField}
        updateForm={updateForm}
        host={host}
        advanced={advanced}
      />
    </>
  );
}
