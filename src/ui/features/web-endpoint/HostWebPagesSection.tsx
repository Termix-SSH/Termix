import { useTranslation, type HostEditorSectionProps } from "@/app-api";
import { AddButton, ButtonGroup, IconButton } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { GlobeIcon, TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import {
  AdvancedBlock,
  FakeSwitch,
  SectionCard,
  SettingRow,
} from "@/components/section-card";
import { Select } from "@/components/select";
import { useToolSwitchShown } from "@/hosts/editor/tool-switch-context";
import {
  MAX_WEB_ENDPOINT_LABEL_LENGTH,
  MAX_WEB_ENDPOINTS,
  type WebEndpoint,
} from "../../../backend/features/web-endpoint/config";
import {
  formPages,
  newPage,
  pageErrors,
  PLUGIN_ID,
  routeOf,
  withRoute,
  type PageErrors,
  type PageRoute,
} from "./pages";

type Settings = Record<string, unknown>;

const ROUTES: PageRoute[] = ["auto", "ssh", "server", "browser"];

/** The pages of one host: name, port, path and how each is reached. */
export function HostWebPagesSection({
  form,
  updateForm,
}: HostEditorSectionProps) {
  const { t } = useTranslation();
  const switchShown = useToolSwitchShown(PLUGIN_ID, "enableWebUi");
  const settings = ((
    form?.pluginSettings as Record<string, Settings> | undefined
  )?.[PLUGIN_ID] ?? {}) as Settings;
  const enabled = settings.enableWebUi === true;
  const pages = formPages(settings);
  const errors = enabled ? pageErrors(pages) : [];

  const change = (patch: (now: Settings) => Settings) =>
    updateForm((current) => {
      const all = (current.pluginSettings ?? {}) as Record<string, Settings>;
      const now = all[PLUGIN_ID] ?? {};
      return {
        ...current,
        pluginSettings: { ...all, [PLUGIN_ID]: { ...now, ...patch(now) } },
      };
    });
  const setPages = (edit: (pages: WebEndpoint[]) => WebEndpoint[]) =>
    change((now) => {
      const endpoints = edit(formPages(now));
      return { webUiConfig: endpoints.length ? { endpoints } : null };
    });
  const setPage = (id: string, next: WebEndpoint) =>
    setPages((list) => list.map((page) => (page.id === id ? next : page)));

  const add = () => {
    const taken = new Set(pages.map((page) => page.label));
    let name = t("form.newName");
    for (let n = 2; taken.has(name); n++) name = `${t("form.newName")} ${n}`;
    setPages((list) => [...list, newPage(name)]);
    // Adding one says the person wants them.
    change(() => ({ enableWebUi: true }));
  };

  return (
    <>
      <SectionCard
        title={t("webPages.title")}
        icon={<GlobeIcon className="size-icon" />}
        actions={
          <AddButton
            compact
            label={t("form.add")}
            disabled={pages.length >= MAX_WEB_ENDPOINTS}
            onClick={add}
          />
        }
        help={{ core: "webPages" }}
      >
        <p className="text-small text-fg-dim">{t("form.description")}</p>
        {(!switchShown || (pages.length > 0 && !enabled)) && (
          <SettingRow label={t("settings.host.enable.label")}>
            <FakeSwitch
              checked={enabled}
              onChange={(value) => change(() => ({ enableWebUi: value }))}
            />
          </SettingRow>
        )}
      </SectionCard>
      {pages.map((page, index) => (
        <PageCard
          key={page.id}
          page={page}
          errors={errors[index] ?? {}}
          onChange={(next) => setPage(page.id, next)}
          onRemove={() =>
            setPages((list) => list.filter((entry) => entry.id !== page.id))
          }
        />
      ))}
    </>
  );
}

function PageCard({
  page,
  errors,
  onChange,
  onRemove,
}: {
  page: WebEndpoint;
  errors: PageErrors;
  onChange: (next: WebEndpoint) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const route = routeOf(page);
  const error = (key: string | undefined) => (key ? t(key) : undefined);
  return (
    <SectionCard
      title={page.label || t("form.newName")}
      icon={<GlobeIcon className="size-icon" />}
      actions={
        <IconButton label={t("form.remove")} onClick={onRemove}>
          <TrashIcon />
        </IconButton>
      }
    >
      <FormRow label={t("form.name")} error={error(errors.label)}>
        <Input
          value={page.label}
          maxLength={MAX_WEB_ENDPOINT_LABEL_LENGTH}
          aria-invalid={!!errors.label}
          onChange={(event) => onChange({ ...page, label: event.target.value })}
        />
      </FormRow>
      <FormRow label={t("form.scheme")}>
        <ButtonGroup
          label={t("form.scheme")}
          value={page.scheme}
          onChange={(scheme) =>
            onChange({
              ...page,
              scheme,
              // Moves along while it is still the usual port.
              port:
                page.port === (page.scheme === "https" ? 443 : 80)
                  ? scheme === "https"
                    ? 443
                    : 80
                  : page.port,
            })
          }
          items={[
            { value: "https", label: "https" },
            { value: "http", label: "http" },
          ]}
        />
      </FormRow>
      <FormRow label={t("form.port")} error={error(errors.port)}>
        <Input
          type="number"
          min={1}
          max={65535}
          value={Number.isFinite(page.port) && page.port ? page.port : ""}
          aria-invalid={!!errors.port}
          onChange={(event) =>
            onChange({ ...page, port: Number(event.target.value) })
          }
        />
      </FormRow>
      <FormRow label={t("form.path")} error={error(errors.path)}>
        <Input
          className="font-mono"
          placeholder="/"
          value={page.path ?? ""}
          aria-invalid={!!errors.path}
          onChange={(event) => onChange({ ...page, path: event.target.value })}
        />
      </FormRow>
      <AdvancedBlock>
        <FormRow label={t("form.route")} hint={t(`form.routeHint.${route}`)}>
          <Select
            value={route}
            onValueChange={(next) =>
              onChange(withRoute(page, next as PageRoute))
            }
            options={ROUTES.map((value) => ({
              value,
              label: t(`form.routes.${value}`),
            }))}
          />
        </FormRow>
      </AdvancedBlock>
    </SectionCard>
  );
}
