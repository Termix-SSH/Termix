import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { Pane } from "@/components/pane";
import { FlatSectionsContext } from "@/components/section-card";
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
        <FlatSectionsContext.Provider value>
          <Appearance
            form={state.form}
            updateForm={state.updateForm}
            setField={state.setField as (key: string, value: unknown) => void}
          />
        </FlatSectionsContext.Provider>
      </HostDefaultsContext.Provider>
      <PlaceFields place="terminal" />
      {state.dirty && (
        <Pane
          as="footer"
          edge="top"
          className="sticky bottom-0 flex justify-end px-3 py-2"
        >
          <Button
            disabled={state.saving}
            onClick={() => void state.saveDefaults()}
          >
            {t("common.save")}
          </Button>
        </Pane>
      )}
    </PlaceBody>
  );
}
