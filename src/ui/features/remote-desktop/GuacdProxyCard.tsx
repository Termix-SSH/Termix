import { useEffect, useState } from "react";
import {
  usePermission,
  usePluginApi,
  useToast,
  useTranslation,
} from "@/app-api";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { SectionCard } from "@/components/section-card";
import { FormRow, FormActions } from "@/components/form-row";

interface GuacdHostResponse {
  hostname: string;
  port: number | null;
  canEdit: boolean;
}

/**
 * A host's own guacd server. Only admins set it, through its own route,
 * since it decides where the server opens a connection.
 */
export function GuacdProxyCard({
  hostId,
  setGuacField,
}: {
  hostId?: string;
  setGuacField: (key: string, value: unknown) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const api = usePluginApi();
  const isAdmin = usePermission("admin.plugins.manage");
  const [hostname, setHostname] = useState("");
  const [port, setPort] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    if (!hostId) return;
    api
      .get<GuacdHostResponse>(`/guacd-host/${hostId}`)
      .then(({ data }) => {
        if (!active) return;
        setHostname(data.hostname ?? "");
        setPort(data.port ? String(data.port) : "");
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [api, hostId]);

  const canEdit = isAdmin && !!hostId;

  const save = async () => {
    if (!hostId) return;
    setSaving(true);
    try {
      const { data } = await api.put<GuacdHostResponse>(
        `/guacd-host/${hostId}`,
        { hostname, port: port ? Number(port) : null },
      );
      setHostname(data.hostname ?? "");
      setPort(data.port ? String(data.port) : "");
      // Keeps the copy the desktop app syncs in step with what was saved.
      setGuacField("guacd-hostname", data.hostname ?? "");
      setGuacField("guacd-port", data.port ? String(data.port) : "");
      toast.success(t("hosts.guac.guacdSaved"));
    } catch {
      toast.error(t("hosts.guac.guacdSaveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionCard title={t("hosts.guac.guacdProxy")} icon={null}>
      <div className="flex flex-col gap-3">
        <FormRow label={t("hosts.guac.guacdHostname")}>
          <Input
            placeholder={t("hosts.guac.guacdHostnamePlaceholder")}
            value={hostname}
            disabled={!canEdit}
            onChange={(e) => setHostname(e.target.value)}
          />
        </FormRow>
        <FormRow
          label={t("hosts.guac.guacdPort")}
          hint={
            !isAdmin
              ? t("hosts.guac.guacdAdminOnly")
              : !hostId
                ? t("hosts.guac.guacdSaveHostFirst")
                : t("hosts.guac.guacdProxyDesc")
          }
        >
          <Input
            type="number"
            placeholder="4822"
            value={port}
            disabled={!canEdit}
            onChange={(e) => setPort(e.target.value)}
          />
        </FormRow>
        {canEdit && (
          <FormActions>
            <Button type="button" disabled={saving} onClick={() => void save()}>
              {t("hosts.guac.guacdSave")}
            </Button>
          </FormActions>
        )}
      </div>
    </SectionCard>
  );
}
