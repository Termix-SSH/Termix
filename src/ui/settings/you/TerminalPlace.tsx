import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { StickyFooter } from "@/components/form-row";
import { useHostForm } from "@/hosts/editor/use-host-form";
import { HostDefaultsContext } from "@/lib/host-defaults-context";
import { withPluginScope } from "@/plugin-host/scope";
import { HostTerminalSettings } from "@/features/ssh-terminal/settings/HostTerminalSettings";
import { PlaceBody } from "../parts";
import { PlaceFields } from "../PlaceFields";

const defaultsTarget = { level: "user" } as const;
const Appearance = withPluginScope("ssh-terminal", HostTerminalSettings);

export default function TerminalPlace() {
  const { t } = useTranslation();
  const state = useHostForm({ host: null, defaultsTarget });
  return (
    <PlaceBody>
      <HostDefaultsContext.Provider value={state.defaults}>
        <>
          <Appearance
            form={state.form}
            updateForm={state.updateForm}
            setField={state.setField as (key: string, value: unknown) => void}
          />
        </>
      </HostDefaultsContext.Provider>
      <PlaceFields place="terminal" />
      {state.dirty && (
        <StickyFooter className="justify-end">
          <Button
            disabled={state.saving}
            onClick={() => void state.saveDefaults()}
          >
            {t("common.save")}
          </Button>
        </StickyFooter>
      )}
    </PlaceBody>
  );
}
