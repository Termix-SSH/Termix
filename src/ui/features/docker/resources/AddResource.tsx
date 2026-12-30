import React from "react";
import { useTranslation } from "@/app-api";
import { FormFooter, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { ToolbarSelect } from "@/components/panel-layout";
import { InlineView } from "@/components/surface/surface-scope";
import { emptyLogin, toLoginChoice } from "../registry/login";
import { LoginFields } from "../registry/LoginFields";
import type { ResourceAction, ResourceKind } from "../types";

const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const IMAGE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._\-/:@]{0,254}$/;
const SUBNET_RE = /^[0-9a-fA-F:.]+\/\d{1,3}$/;
const DRIVERS = ["bridge", "overlay", "macvlan", "ipvlan"] as const;
const EMPTY = { name: "", driver: "bridge", subnet: "" };

type Form = typeof EMPTY;

function isValid(kind: ResourceKind, form: Form): boolean {
  if (kind === "image") return IMAGE_RE.test(form.name);
  if (!NAME_RE.test(form.name)) return false;
  return kind !== "network" || !form.subnet || SUBNET_RE.test(form.subnet);
}

/** The form that pulls an image or makes a volume or network. */
export function AddResource({
  kind,
  open,
  onOpenChange,
  offersLogin,
  runAction,
}: {
  kind: ResourceKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offersLogin: boolean;
  runAction: (
    action: ResourceAction,
    body: Record<string, unknown>,
    key: string,
  ) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = React.useState(false);
  const [form, setForm] = React.useState<Form>(EMPTY);
  const [login, setLogin] = React.useState(() => emptyLogin());
  const set = (patch: Partial<Form>) =>
    setForm((current) => ({ ...current, ...patch }));

  const send = () => {
    if (kind === "image") {
      return runAction(
        "pull-image",
        { image: form.name.trim(), login: toLoginChoice(login) },
        "create",
      );
    }
    if (kind === "volume") {
      return runAction("create-volume", { name: form.name }, "create");
    }
    return runAction(
      "create-network",
      {
        name: form.name,
        driver: form.driver,
        subnet: form.subnet.trim() || undefined,
      },
      "create",
    );
  };

  const create = async () => {
    setSaving(true);
    const ok = await send();
    setSaving(false);
    if (ok) {
      onOpenChange(false);
      setForm(EMPTY);
      setLogin(emptyLogin());
    }
  };

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={t(`docker.resources.${kind}.add`)}
      footer={
        <FormFooter
          onCancel={() => onOpenChange(false)}
          onSave={() => void create()}
          saveLabel={t(`docker.resources.${kind}.save`)}
          cancelLabel={t("common.cancel")}
          saving={saving}
          disabled={!isValid(kind, form)}
        />
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <FormRow
          label={
            kind === "image"
              ? t("docker.resources.image.ref")
              : t("docker.name")
          }
          htmlFor="docker-resource-name"
          hint={
            kind === "image" ? t("docker.resources.image.refHint") : undefined
          }
        >
          <Input
            id="docker-resource-name"
            autoFocus
            value={form.name}
            onChange={(event) => set({ name: event.target.value })}
            placeholder={kind === "image" ? "nginx:latest" : "app-data"}
            spellCheck={false}
            className="font-mono"
          />
        </FormRow>
        {kind === "image" && offersLogin && (
          <LoginFields value={login} onChange={setLogin} />
        )}
        {kind === "network" && (
          <>
            <FormRow label={t("docker.resources.driver")}>
              <ToolbarSelect
                value={form.driver}
                onChange={(driver) => set({ driver })}
                label={t("docker.resources.driver")}
                options={DRIVERS.map((driver) => ({
                  value: driver,
                  label: driver,
                }))}
              />
            </FormRow>
            <FormRow
              label={t("docker.resources.network.subnet")}
              htmlFor="docker-network-subnet"
            >
              <Input
                id="docker-network-subnet"
                value={form.subnet}
                onChange={(event) => set({ subnet: event.target.value })}
                placeholder="10.20.0.0/24"
                spellCheck={false}
                className="font-mono"
              />
            </FormRow>
          </>
        )}
      </div>
    </InlineView>
  );
}
