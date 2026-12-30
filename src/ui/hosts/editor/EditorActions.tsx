import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { HostDataItems } from "@/components/data-view/DataSlot";
import { ErrorLine } from "@/components/form-row";
import {
  hostEditorToolbarItemsFor,
  useHostEditorToolbarItems,
} from "@/registry/host-contributions";
import type { Host } from "@/types/ui-types";
import { HostTestLine } from "./host-test";
import type { useHostTest } from "./use-host-test";
import type { HostFormState } from "./use-host-form";

type HostTest = ReturnType<typeof useHostTest>;

/** Save, Save and connect, Test and whatever a feature adds. */
export function EditorActions({
  host,
  state,
  test,
  canConnect,
  onSave,
}: {
  host: Host | null;
  state: HostFormState;
  test: HostTest;
  canConnect: boolean;
  onSave: (connect: boolean) => void;
}) {
  const { t } = useTranslation();
  const toolbarItems = useHostEditorToolbarItems();
  const { defaultsMode, protocols, readOnly } = state;
  const toolbar =
    host && !defaultsMode ? hostEditorToolbarItemsFor(toolbarItems, host) : [];
  const extras = toolbar.length > 0 && host && (
    <HostDataItems host={host} items={toolbar} />
  );
  if (readOnly) return extras;

  const connects = canConnect && !defaultsMode;
  // A new host can be saved as it is, a saved one only once changed.
  const saveDisabled = !(!host && !defaultsMode) && !state.dirty;
  return (
    <>
      {connects && (
        <Button
          variant="primary"
          busy={state.saving}
          disabled={saveDisabled}
          onClick={() => onSave(true)}
        >
          {t("hostEditor.saveAndConnect")}
        </Button>
      )}
      <Button
        variant={connects ? "normal" : "primary"}
        busy={state.saving}
        disabled={saveDisabled}
        onClick={() => onSave(false)}
      >
        {defaultsMode ? t("hostDefaults.save") : t("common.save")}
      </Button>
      {!defaultsMode && protocols.enableSsh && (
        <Button
          busy={test.testing}
          disabled={!state.form.ip.trim()}
          onClick={() => void test.run()}
        >
          {t("hostEditor.test.button")}
        </Button>
      )}
      {extras}
    </>
  );
}

/** How the connection test went, and how much is left to fix. */
export function EditorStatus({
  state,
  test,
  errorCount,
}: {
  state: HostFormState;
  test: HostTest;
  errorCount: number;
}) {
  const { t } = useTranslation();
  return (
    <>
      {!state.defaultsMode && state.protocols.enableSsh && (
        <HostTestLine result={test.result} />
      )}
      {errorCount > 0 && (
        <ErrorLine>
          {t("hostEditor.fixErrors", { count: errorCount })}
        </ErrorLine>
      )}
    </>
  );
}
