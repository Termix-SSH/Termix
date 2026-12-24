import type { ReactNode } from "react";
import { useTranslation } from "@/app-api";
import { ButtonGroup } from "@/components/button";
import { ErrorLine, FormActions, FormRow } from "@/components/form-row";
import { ArrowSwitchIcon, TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { List, ListRow } from "@/components/list";
import { SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import { kit } from "@/components/kit-looks";
import type { SavedPair } from "./saved-pairs";
import type { SyncCompare, SyncDirection, SyncSetup } from "./scan";

/** Which folders to sync and how. */
export function SyncForm({
  hostName,
  setup,
  onChange,
  pairs,
  onPair,
  onForget,
  badIgnore,
  error,
  disabled,
  actions,
}: {
  hostName: string;
  setup: SyncSetup;
  onChange: (change: Partial<SyncSetup>) => void;
  pairs: SavedPair[];
  onPair: (pair: SavedPair) => void;
  onForget: (pair: SavedPair) => void;
  badIgnore: string | null;
  error: string | null;
  disabled: boolean;
  actions: ReactNode;
}) {
  const { t } = useTranslation();
  const title = ({ direction, localPath, remotePath }: SavedPair) =>
    direction === "toHost"
      ? `${localPath} > ${remotePath}`
      : `${remotePath} > ${localPath}`;

  return (
    <>
      {pairs.length > 0 && (
        <SectionCard
          title={t("sftpTransfer.sync.saved")}
          icon={<ArrowSwitchIcon />}
        >
          <List label={t("sftpTransfer.sync.saved")} className={kit.field}>
            {pairs.map((pair) => (
              <ListRow
                key={pair.id}
                icon={<ArrowSwitchIcon />}
                title={
                  <span
                    className="block truncate font-mono"
                    title={title(pair)}
                  >
                    {title(pair)}
                  </span>
                }
                onSelect={disabled ? undefined : () => onPair(pair)}
                menu={[
                  {
                    id: "preview",
                    label: t("sftpTransfer.sync.preview"),
                    icon: <ArrowSwitchIcon />,
                    disabled,
                    onSelect: () => onPair(pair),
                  },
                  {
                    id: "delete",
                    label: t("sftpTransfer.sync.deletePair"),
                    icon: <TrashIcon />,
                    danger: true,
                    onSelect: () => onForget(pair),
                  },
                ]}
              />
            ))}
          </List>
        </SectionCard>
      )}
      <SectionCard title={t("sftpTransfer.sync.folders")}>
        <p className="text-small text-fg-dim">{t("sftpTransfer.sync.intro")}</p>
        <FormRow label={t("sftpTransfer.sync.direction")}>
          <ButtonGroup<SyncDirection>
            label={t("sftpTransfer.sync.direction")}
            value={setup.direction}
            onChange={(direction) => onChange({ direction })}
            items={[
              {
                value: "toHost",
                label: t("sftpTransfer.sync.toHost", { name: hostName }),
              },
              {
                value: "toComputer",
                label: t("sftpTransfer.sync.toComputer"),
              },
            ]}
          />
        </FormRow>
        <FormRow label={t("sftpTransfer.sync.localFolder")}>
          <Input
            className="font-mono"
            value={setup.localPath}
            disabled={disabled}
            spellCheck={false}
            onChange={(event) => onChange({ localPath: event.target.value })}
          />
        </FormRow>
        <FormRow
          label={t("sftpTransfer.sync.remoteFolder", { name: hostName })}
        >
          <Input
            className="font-mono"
            value={setup.remotePath}
            disabled={disabled}
            spellCheck={false}
            onChange={(event) => onChange({ remotePath: event.target.value })}
          />
        </FormRow>
        <FormRow
          label={t("sftpTransfer.sync.compare")}
          hint={
            setup.compare === "checksum"
              ? t("sftpTransfer.sync.compareChecksumHint")
              : undefined
          }
        >
          <Select
            value={setup.compare}
            disabled={disabled}
            onValueChange={(value) =>
              onChange({ compare: value as SyncCompare })
            }
            options={[
              { value: "time", label: t("sftpTransfer.sync.compareTime") },
              {
                value: "checksum",
                label: t("sftpTransfer.sync.compareChecksum"),
              },
            ]}
          />
        </FormRow>
        <FormRow
          label={t("sftpTransfer.sync.ignore")}
          hint={t("sftpTransfer.sync.ignoreHint")}
          error={
            badIgnore
              ? t("sftpTransfer.sync.ignoreBad", { line: badIgnore })
              : undefined
          }
        >
          <Textarea
            rows={4}
            className="font-mono"
            value={setup.ignore}
            disabled={disabled}
            spellCheck={false}
            onChange={(event) => onChange({ ignore: event.target.value })}
          />
        </FormRow>
        <FormRow
          label={t("sftpTransfer.sync.deleteExtra")}
          hint={t("sftpTransfer.sync.deleteExtraHint")}
        >
          <Switch
            checked={setup.deleteExtra}
            disabled={disabled}
            onCheckedChange={(deleteExtra) => onChange({ deleteExtra })}
          />
        </FormRow>
        {error && <ErrorLine>{error}</ErrorLine>}
        <FormActions>{actions}</FormActions>
      </SectionCard>
    </>
  );
}
