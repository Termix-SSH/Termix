import { ClockIcon, CloudIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";
import { Switch } from "@/components/switch";
import {
  NumberField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { hourOptions, pathStyleFor, zoneOptions } from "@/lib/backup-fields";
import type { Config, Form, SetField } from "./backup-form";

/** The bucket and the keys it is reached with. */
export function BucketSection({
  config,
  form,
  set,
}: {
  config: Config | null;
  form: Form;
  set: SetField;
}) {
  const { t } = useTranslation();
  return (
    <SectionCard
      title={t("backup.where")}
      icon={<CloudIcon />}
      help={{ core: "importExport" }}
    >
      <TextField
        label={t("backup.endpoint")}
        hint={t("backup.endpointHint")}
        value={form.endpoint}
        placeholder="https://minio.example.com:9000"
        onChange={(value) => set("endpoint", value)}
      />
      <TextField
        label={t("backup.region")}
        value={form.region}
        placeholder="us-east-1"
        onChange={(value) => set("region", value)}
      />
      <TextField
        label={t("backup.bucket")}
        value={form.bucket}
        onChange={(value) => set("bucket", value)}
      />
      <TextField
        label={t("backup.folder")}
        value={form.prefix}
        placeholder="termix/"
        onChange={(value) => set("prefix", value)}
      />
      <TextField
        label={t("backup.accessKey")}
        value={form.accessKeyId}
        onChange={(value) => set("accessKeyId", value)}
      />
      <FormRow
        label={t("backup.secretKey")}
        hint={config?.s3 ? t("backup.secretKept") : undefined}
      >
        <PasswordInput
          autoComplete="new-password"
          value={form.secretAccessKey}
          placeholder={config?.s3 ? "••••••••" : undefined}
          onChange={(e) => set("secretAccessKey", e.target.value)}
        />
      </FormRow>
      <AdvancedBlock>
        <div className="flex flex-col gap-3 p-3">
          <FormRow label={t("backup.pathStyle")}>
            <Switch
              checked={pathStyleFor(form.endpoint, form.pathStyle)}
              onCheckedChange={(value) => set("pathStyle", value)}
            />
          </FormRow>
          <TextAreaField
            label={t("backup.ca")}
            hint={t("backup.caHint")}
            mono
            value={form.ca}
            placeholder="-----BEGIN CERTIFICATE-----"
            onChange={(value) => set("ca", value)}
          />
        </div>
      </AdvancedBlock>
    </SectionCard>
  );
}

/** How often, how many to keep and the passphrase. */
export function ScheduleSection({
  config,
  form,
  set,
}: {
  config: Config | null;
  form: Form;
  set: SetField;
}) {
  const { t } = useTranslation();
  return (
    <SectionCard title={t("backup.when")} icon={<ClockIcon />}>
      <SelectField
        label={t("backup.schedule")}
        value={form.schedule}
        onChange={(value) => set("schedule", value as Form["schedule"])}
        options={[
          { value: "off", label: t("backup.scheduleOff") },
          { value: "daily", label: t("backup.scheduleDaily") },
          { value: "weekly", label: t("backup.scheduleWeekly") },
        ]}
      />
      {form.schedule !== "off" && (
        <>
          <SelectField
            label={t("backup.hour")}
            value={String(form.hour)}
            onChange={(value) => set("hour", Number(value))}
            options={hourOptions()}
          />
          <SelectField
            label={t("backup.zone")}
            value={form.zone}
            onChange={(value) => set("zone", value)}
            options={zoneOptions(form.zone)}
          />
        </>
      )}
      <NumberField
        label={t("backup.keep")}
        value={form.keep}
        min={1}
        max={365}
        onChange={(value) =>
          set("keep", Math.min(365, Math.max(1, Math.floor(value) || 1)))
        }
      />
      <FormRow label={t("backup.passphrase")} hint={t("backup.passphraseHint")}>
        <PasswordInput
          autoComplete="new-password"
          value={form.passphrase}
          placeholder={config?.hasPassphrase ? t("backup.passphraseKept") : ""}
          onChange={(e) => set("passphrase", e.target.value)}
        />
      </FormRow>
    </SectionCard>
  );
}
