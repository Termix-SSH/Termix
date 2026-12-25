import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import {
  AlertIcon,
  ContainerIcon,
  PlusIcon,
  TrashIcon,
} from "@/components/icons";
import { Input } from "@/components/input";
import { LoadingState } from "@/components/loading-state";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { copyToClipboard } from "@/lib/clipboard";
import { getErrorMessage } from "@/lib/error-message";
import {
  composeText,
  IMAGE_REF_RE,
  parseEnvText,
  RESTART_POLICIES,
  runCommandText,
  specProblem,
  specWarnings,
  type ImageDefaults,
  type RestartPolicy,
} from "@/types/docker-create";
import { copyForm } from "../containers/container-details";
import { DockerApiError, useDockerApi } from "../docker-api";
import { emptyLogin, toLoginChoice } from "../registry/login";
import { CheckLine, LoginFields } from "../registry/LoginFields";
import {
  emptyForm,
  mergeEnv,
  prefill,
  row,
  toSpec,
  type CreateForm,
  type Row,
} from "./create-form";

type ListKey = "ports" | "mounts" | "env" | "labels";

/** One line of a list: its fields side by side and a remove button. */
function ListLine({
  onRemove,
  removeLabel,
  children,
}: {
  onRemove: () => void;
  removeLabel: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {children}
      </div>
      <IconButton label={removeLabel} onClick={onRemove}>
        <TrashIcon />
      </IconButton>
    </div>
  );
}

const FIELD = "min-w-short-field flex-1 font-mono";

/**
 * A new container from an image, with the command it makes. A saved image
 * fills in its ports, volumes and env.
 */
export function CreateContainerPage({
  sessionId,
  runtime,
  image,
  copyOf,
  onDone,
  onCancel,
}: {
  sessionId: string;
  runtime: "docker" | "podman";
  /** Starts with this image, like one picked in the image list. */
  image?: string;
  /** Starts with the settings of this container. */
  copyOf?: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const id = React.useId();
  const isMobile = useIsMobile();
  const [form, setForm] = React.useState<CreateForm>(() => emptyForm(image));
  const [login, setLogin] = React.useState(() => emptyLogin());
  const [defaults, setDefaults] = React.useState<ImageDefaults | null>(null);
  const [reading, setReading] = React.useState<"read" | "pull" | null>(null);
  const [networks, setNetworks] = React.useState<string[]>([]);
  const [pasting, setPasting] = React.useState<string | null>(null);
  const [touched, setTouched] = React.useState(false);
  const [saving, setSaving] = React.useState<"start" | "create" | null>(null);
  const [leftOut, setLeftOut] = React.useState<string[]>([]);
  const [copying, setCopying] = React.useState(!!copyOf);
  const read = React.useRef("");

  const spec = toSpec(form, defaults);
  const problem = specProblem(spec);
  const warnings = specWarnings(spec);
  const command = runCommandText(spec, runtime);

  const set = <K extends keyof CreateForm>(key: K, value: CreateForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const change = <K extends ListKey>(
    key: K,
    rowId: number,
    patch: Partial<CreateForm[K][number]>,
  ) =>
    setForm((current) => ({
      ...current,
      [key]: (current[key] as Row<object>[]).map((item) =>
        item.id === rowId ? { ...item, ...patch, fromImage: false } : item,
      ),
    }));

  const add = <K extends ListKey>(key: K, values: object) =>
    setForm((current) => ({
      ...current,
      [key]: [...(current[key] as Row<object>[]), row(values)],
    }));

  const remove = (key: ListKey, rowId: number) =>
    setForm((current) => ({
      ...current,
      [key]: (current[key] as Row<object>[]).filter(
        (item) => item.id !== rowId,
      ),
    }));

  React.useEffect(() => {
    let cancelled = false;
    docker
      .listNetworks(sessionId)
      .then((list) => {
        if (!cancelled) {
          setNetworks(list.map((network) => network.name));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [docker, sessionId]);

  const readImage = React.useCallback(
    async (name: string) => {
      if (!IMAGE_REF_RE.test(name) || read.current === name) return;
      read.current = name;
      setReading("read");
      try {
        const found = await docker.imageDefaults(sessionId, name);
        if (read.current !== name) return;
        setDefaults(found);
        if (found.present) setForm((current) => prefill(current, found));
      } catch {
        read.current = "";
        setDefaults(null);
      } finally {
        setReading(null);
      }
    },
    [docker, sessionId],
  );

  React.useEffect(() => {
    if (image) void readImage(image);
  }, [image, readImage]);

  React.useEffect(() => {
    if (!copyOf) return;
    let cancelled = false;
    void (async () => {
      try {
        const details = await docker.containerDetails(sessionId, copyOf);
        const name = details.Config?.Image ?? "";
        const found = await docker.imageDefaults(sessionId, name);
        if (cancelled) return;
        const copy = copyForm(details, found);
        // The image is known now, so leaving its field doesn't read it again
        // and bring back a port or volume this container does without.
        read.current = name;
        setDefaults(found);
        setForm(copy.form);
        setLeftOut(copy.leftOut);
      } catch (error) {
        if (!cancelled) {
          toast.error(getErrorMessage(error, t("docker.create.copyFailed")));
        }
      } finally {
        if (!cancelled) setCopying(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [copyOf, docker, sessionId, t]);

  const pull = async () => {
    setReading("pull");
    try {
      await docker.resourceAction(sessionId, "pull-image", {
        image: spec.image,
        login: toLoginChoice(login),
      });
      read.current = "";
      await readImage(spec.image);
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.create.pullFailed")));
    } finally {
      setReading(null);
    }
  };

  const create = async (start: boolean) => {
    setTouched(true);
    if (problem || saving) return;
    setSaving(start ? "start" : "create");
    const name = spec.name || spec.image;
    try {
      await docker.createContainer(sessionId, {
        spec,
        start,
        login: toLoginChoice(login),
      });
      toast.success(
        t(start ? "docker.create.started" : "docker.create.created", { name }),
      );
      onDone();
    } catch (error) {
      // Made but not started: it is in the list, so go there.
      if (error instanceof DockerApiError && error.containerId) {
        toast.error(
          t("docker.create.notStarted", { name, error: error.message }),
        );
        onDone();
        return;
      }
      toast.error(getErrorMessage(error, t("docker.create.failed")));
    } finally {
      setSaving(null);
    }
  };

  const copy = (text: string) =>
    void copyToClipboard(text).then(() =>
      toast.success(t("docker.create.copied")),
    );

  const text = (
    key: "name" | "command" | "user" | "memory" | "cpus",
    label: string,
    placeholder: string,
    hint?: string,
  ) => (
    <FormRow label={label} htmlFor={`${id}-${key}`} hint={hint}>
      <Input
        id={`${id}-${key}`}
        value={form[key]}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        className="font-mono"
        onChange={(event) => set(key, event.target.value)}
      />
    </FormRow>
  );

  const addButton = (key: ListKey, values: object, label: string) => (
    <Button className="self-start" onClick={() => add(key, values)}>
      <PlusIcon />
      {label}
    </Button>
  );

  if (copying) return <LoadingState label={t("docker.create.copying")} />;

  return (
    <FormPage
      // A phone's row only has room for the buttons.
      title={isMobile ? undefined : t("docker.create.title")}
      subPage
      onCancel={onCancel}
      actions={
        <>
          <Button
            variant="primary"
            busy={saving === "start"}
            disabled={!!saving}
            onClick={() => void create(true)}
          >
            {t("docker.create.createStart")}
          </Button>
          <Button
            busy={saving === "create"}
            disabled={!!saving}
            onClick={() => void create(false)}
          >
            {t("docker.create.createOnly")}
          </Button>
        </>
      }
      status={
        touched &&
        problem && (
          <ErrorLine>
            {t(`docker.create.problem.${problem.field}`, {
              value: problem.value,
            })}
          </ErrorLine>
        )
      }
      end={
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      }
    >
      <SectionCard
        title={t("docker.create.container")}
        icon={<ContainerIcon />}
      >
        {copyOf && (
          <p className="text-small text-fg-dim">
            {t("docker.create.copyHint")}
          </p>
        )}
        {leftOut.length > 0 && (
          <p role="alert" className="text-small text-warn">
            {t("docker.create.leftOut", { flags: leftOut.join(", ") })}
          </p>
        )}
        <FormRow
          label={t("docker.image")}
          htmlFor={`${id}-image`}
          hint={
            defaults && !defaults.present
              ? t("docker.create.notOnHost")
              : reading === "read"
                ? t("docker.create.reading")
                : t("docker.create.imageHint")
          }
        >
          <div className="flex min-w-0 items-center gap-2">
            <Input
              id={`${id}-image`}
              autoFocus={!image}
              value={form.image}
              placeholder="nginx:latest"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 font-mono"
              onChange={(event) => {
                set("image", event.target.value);
                setDefaults(null);
                read.current = "";
              }}
              onBlur={() => void readImage(form.image.trim())}
              onKeyDown={(event) => {
                if (event.key === "Enter") void readImage(form.image.trim());
              }}
            />
            {defaults && !defaults.present && (
              <Button busy={reading === "pull"} onClick={() => void pull()}>
                {t("docker.create.pullNow")}
              </Button>
            )}
          </div>
        </FormRow>
        <LoginFields value={login} onChange={setLogin} />
        {text("name", t("docker.name"), t("docker.create.namePlaceholder"))}
        <FormRow label={t("docker.restartPolicy.label")}>
          <Select
            value={form.restart}
            onValueChange={(value) => set("restart", value as RestartPolicy)}
            options={RESTART_POLICIES.map((value) => ({
              value,
              label: t(`docker.restartPolicy.${value}`),
            }))}
          />
        </FormRow>
        <FormRow label={t("docker.create.network")}>
          <Select
            value={form.network}
            onValueChange={(value) => set("network", value)}
            options={[
              { value: "", label: t("docker.create.defaultNetwork") },
              ...networks.map((name) => ({ value: name, label: name })),
            ]}
          />
        </FormRow>
      </SectionCard>

      <SectionCard title={t("docker.ports")}>
        {form.ports.map((port) => (
          <ListLine
            key={port.id}
            removeLabel={t("docker.create.removePort")}
            onRemove={() => remove("ports", port.id)}
          >
            <Input
              aria-label={t("docker.create.hostPort")}
              placeholder={t("docker.create.hostPort")}
              inputMode="numeric"
              value={port.host}
              className={FIELD}
              onChange={(event) =>
                change("ports", port.id, { host: event.target.value })
              }
            />
            <Input
              aria-label={t("docker.create.containerPort")}
              placeholder={t("docker.create.containerPort")}
              inputMode="numeric"
              value={port.container}
              className={FIELD}
              onChange={(event) =>
                change("ports", port.id, { container: event.target.value })
              }
            />
            <Select
              className="w-short-field shrink-0"
              aria-label={t("docker.create.protocol")}
              value={port.protocol}
              onValueChange={(value) =>
                change("ports", port.id, {
                  protocol: value === "udp" ? "udp" : "tcp",
                })
              }
              options={[
                { value: "tcp", label: "TCP" },
                { value: "udp", label: "UDP" },
              ]}
            />
          </ListLine>
        ))}
        {addButton(
          "ports",
          { host: "", container: "", protocol: "tcp" },
          t("docker.create.addPort"),
        )}
      </SectionCard>

      <SectionCard title={t("docker.resources.volume.title")}>
        {form.mounts.map((mount) => (
          <ListLine
            key={mount.id}
            removeLabel={t("docker.create.removeVolume")}
            onRemove={() => remove("mounts", mount.id)}
          >
            <Input
              aria-label={t("docker.create.source")}
              placeholder={t("docker.create.source")}
              value={mount.source}
              spellCheck={false}
              className={FIELD}
              onChange={(event) =>
                change("mounts", mount.id, { source: event.target.value })
              }
            />
            <Input
              aria-label={t("docker.create.target")}
              placeholder={t("docker.create.target")}
              value={mount.target}
              spellCheck={false}
              className={FIELD}
              onChange={(event) =>
                change("mounts", mount.id, { target: event.target.value })
              }
            />
            <CheckLine
              checked={!!mount.readOnly}
              onChange={(readOnly) => change("mounts", mount.id, { readOnly })}
            >
              {t("docker.create.readOnly")}
            </CheckLine>
          </ListLine>
        ))}
        {addButton(
          "mounts",
          { source: "", target: "", readOnly: false },
          t("docker.create.addVolume"),
        )}
      </SectionCard>

      <SectionCard
        title={t("docker.create.environment")}
        actions={
          <Button onClick={() => setPasting(pasting === null ? "" : null)}>
            {t("docker.create.pasteEnv")}
          </Button>
        }
      >
        {pasting !== null && (
          <div className="flex flex-col gap-2">
            <Textarea
              aria-label={t("docker.create.pasteEnv")}
              autoFocus
              rows={6}
              value={pasting}
              placeholder={"KEY=value\nOTHER=value"}
              spellCheck={false}
              className="font-mono"
              onChange={(event) => setPasting(event.target.value)}
            />
            <Button
              className="self-start"
              disabled={parseEnvText(pasting).length === 0}
              onClick={() => {
                set("env", mergeEnv(form.env, parseEnvText(pasting)));
                setPasting(null);
              }}
            >
              {t("docker.create.addPasted")}
            </Button>
          </div>
        )}
        {form.env.map((entry) => (
          <ListLine
            key={entry.id}
            removeLabel={t("docker.create.removeVariable")}
            onRemove={() => remove("env", entry.id)}
          >
            <Input
              aria-label={t("docker.create.variableName")}
              placeholder={t("docker.create.variableName")}
              value={entry.key}
              spellCheck={false}
              className={FIELD}
              onChange={(event) =>
                change("env", entry.id, { key: event.target.value })
              }
            />
            <Input
              aria-label={t("docker.create.variableValue")}
              placeholder={t("docker.create.variableValue")}
              value={entry.value}
              autoComplete="off"
              spellCheck={false}
              className={FIELD}
              onChange={(event) =>
                change("env", entry.id, { value: event.target.value })
              }
            />
          </ListLine>
        ))}
        {addButton(
          "env",
          { key: "", value: "" },
          t("docker.create.addVariable"),
        )}
      </SectionCard>

      <AdvancedBlock>
        {text(
          "command",
          t("docker.create.command"),
          defaults?.command || t("docker.create.fromImage"),
        )}
        {text(
          "user",
          t("docker.create.user"),
          defaults?.user || t("docker.create.fromImage"),
        )}
        {text(
          "memory",
          t("docker.memory"),
          "512m",
          t("docker.create.memoryHint"),
        )}
        {text("cpus", t("docker.create.cpus"), "1.5")}
        <FormRow label={t("docker.create.labels")}>
          <div className="flex flex-col gap-2">
            {form.labels.map((label) => (
              <ListLine
                key={label.id}
                removeLabel={t("docker.create.removeLabel")}
                onRemove={() => remove("labels", label.id)}
              >
                <Input
                  aria-label={t("docker.create.labelName")}
                  placeholder={t("docker.create.labelName")}
                  value={label.key}
                  spellCheck={false}
                  className={FIELD}
                  onChange={(event) =>
                    change("labels", label.id, { key: event.target.value })
                  }
                />
                <Input
                  aria-label={t("docker.create.variableValue")}
                  placeholder={t("docker.create.variableValue")}
                  value={label.value}
                  spellCheck={false}
                  className={FIELD}
                  onChange={(event) =>
                    change("labels", label.id, { value: event.target.value })
                  }
                />
              </ListLine>
            ))}
            {addButton(
              "labels",
              { key: "", value: "" },
              t("docker.create.addLabel"),
            )}
          </div>
        </FormRow>
        <FormRow label={t("docker.create.privileged")}>
          <Switch
            aria-label={t("docker.create.privileged")}
            checked={form.privileged}
            onCheckedChange={(value) => set("privileged", value)}
          />
        </FormRow>
      </AdvancedBlock>

      <SectionCard
        title={t("docker.create.preview")}
        actions={
          <>
            <Button onClick={() => copy(command)}>
              {t("docker.create.copy")}
            </Button>
            <Button onClick={() => copy(composeText(spec))}>
              {t("docker.create.copyCompose")}
            </Button>
          </>
        }
      >
        {warnings.map((warning) => (
          <p
            key={warning}
            role="alert"
            className="flex items-start gap-1 text-small text-warn"
          >
            <AlertIcon className="size-icon shrink-0" />
            <span className="min-w-0">
              {t(`docker.create.warning.${warning}`)}
            </span>
          </p>
        ))}
        <pre
          tabIndex={0}
          translate="no"
          className="overflow-x-auto font-mono text-small text-fg"
        >
          {command}
        </pre>
      </SectionCard>
    </FormPage>
  );
}
