import { AlertIcon, DeviceDesktopIcon, ServerIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { List, ListRow } from "@/components/list";
import { Card } from "@/components/card";
import type { ImportWarning } from "../../../types/app-import.js";
import type { Preview, PreviewHost } from "./app-import";

/** The hosts an import would add. */
export function PreviewCard({ preview }: { preview: Preview }) {
  const { t } = useTranslation();

  const hostText = (host: PreviewHost) =>
    [
      `${host.username ? `${host.username}@` : ""}${host.ip}:${host.port}`,
      host.connectionType.toUpperCase(),
      host.folder.join(" / "),
      host.via?.length
        ? t("appImport.via", { hosts: host.via.join(", ") })
        : "",
      host.existing
        ? t("appImport.existing", { name: host.existing })
        : host.implied
          ? t("appImport.jumpHost")
          : "",
      host.hasKey ? t("appImport.withKey") : "",
      host.hasPassword ? t("appImport.withPassword") : "",
    ]
      .filter(Boolean)
      .join(" | ");

  return (
    <Card
      title={t("appImport.found", {
        count: preview.hosts.length,
        app: t(`appImport.apps.${preview.format}`),
      })}
      icon={<ServerIcon />}
      as="section"
      titleAs="h2"
      flush
    >
      <List
        empty={
          <p className="px-3 py-2 text-normal text-fg-dim">
            {t("hosts.importNoHosts")}
          </p>
        }
      >
        {preview.hosts.map((host, index) => (
          <ListRow
            key={`${host.folder.join("/")}/${host.name}/${index}`}
            icon={
              host.connectionType === "rdp" || host.connectionType === "vnc" ? (
                <DeviceDesktopIcon className="size-icon" />
              ) : (
                <ServerIcon className="size-icon" />
              )
            }
            title={host.name}
            detail={hostText(host)}
          />
        ))}
      </List>
    </Card>
  );
}

/** What an import could only take in part, with any command lines whole. */
export function WarningsCard({ warnings }: { warnings: ImportWarning[] }) {
  const { t } = useTranslation();
  if (!warnings.length) return null;
  const commands = warnings.filter((w) => w.code === "proxyCommand");

  const warningText = (warning: ImportWarning) =>
    t(`appImport.warning.${warning.code}`, {
      // Command lines are listed whole below the list.
      detail: warning.code === "proxyCommand" ? "" : (warning.detail ?? ""),
    });

  return (
    <Card
      title={t("appImport.warnings", { count: warnings.length })}
      icon={<AlertIcon />}
      as="section"
      titleAs="h2"
      flush
    >
      <List endLine={commands.length > 0}>
        {warnings.map((warning, index) => (
          <ListRow
            key={`${warning.name}/${index}`}
            icon={<AlertIcon className="size-icon text-warn" />}
            title={warning.name}
            detail={warningText(warning)}
          />
        ))}
      </List>
      {commands.length > 0 && (
        <pre
          tabIndex={0}
          translate="no"
          className="max-h-side-list min-w-0 overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-small text-fg-dim"
        >
          {commands.map((w) => `${w.name}\n    ${w.detail ?? ""}`).join("\n")}
        </pre>
      )}
    </Card>
  );
}

export function NotImportedCard({ entries }: { entries: Preview["skipped"] }) {
  const { t } = useTranslation();
  if (!entries.length) return null;

  const skipText = ({ code, detail = "" }: Preview["skipped"][number]) =>
    code === "protocol" && /serial/i.test(detail)
      ? t("appImport.skip.serial")
      : t(`appImport.skip.${code}`, { detail });

  return (
    <Card
      title={t("appImport.notImported", { count: entries.length })}
      icon={<AlertIcon />}
      as="section"
      titleAs="h2"
      flush
    >
      <List>
        {entries.map((entry, index) => (
          <ListRow
            key={`${entry.name}/${index}`}
            title={entry.name}
            detail={skipText(entry)}
          />
        ))}
      </List>
    </Card>
  );
}

export function ImportErrorsCard({ errors }: { errors: string[] }) {
  const { t } = useTranslation();
  if (!errors.length) return null;
  return (
    <Card
      title={t("appImport.errors", { count: errors.length })}
      icon={<AlertIcon />}
      as="section"
      titleAs="h2"
      flush
    >
      <List>
        {errors.map((error, index) => (
          <ListRow
            key={index}
            icon={<AlertIcon className="size-icon text-error" />}
            title={error}
          />
        ))}
      </List>
    </Card>
  );
}
