import * as React from "react";
import { useTranslation } from "react-i18next";
import { getUserInfo } from "@/main-axios";
import { getHttpsSettings, updateHttpsSettings } from "@/api/settings-api";
import {
  getCredentialStorage,
  getHostKeyPolicy,
  updateCredentialStorage,
  updateHostKeyPolicy,
} from "@/api/user-management-api";
import { usePermissions } from "@/hooks/use-permissions";
import { useSettings } from "../context";
import { Advanced, Block, Muted, PlaceBody, ServerSwitch } from "../parts";
import { PlaceFields } from "../PlaceFields";
import { AdminWaitMinutes, WaitingChanges } from "./AdminWait";
import { AllowedAddresses } from "./AllowedAddresses";
import { AuditForwarding } from "./AuditForwarding";
import { AuditLog } from "./AuditLog";
import { KeyRotation } from "./KeyRotation";
import { ScanPublic } from "./ScanPublic";
import { Sessions } from "./Sessions";
import { ServerApiKeys } from "./ServerApiKeys";
import { Tls } from "./Tls";

export function ForceHttps() {
  const { t } = useTranslation();
  const [noTls, setNoTls] = React.useState(false);
  return (
    <>
      <ServerSwitch
        id="security.forceHttps"
        label={t("admin.forceHttps")}
        hint={t("admin.forceHttpsDesc")}
        load={() =>
          getHttpsSettings().then((state) => {
            setNoTls(state.forceHttps && !state.tlsEnabled);
            return state.forceHttps;
          })
        }
        save={(on) =>
          updateHttpsSettings(on).then((state) => {
            setNoTls(state.forceHttps && !state.tlsEnabled);
            return state;
          })
        }
      />
      {noTls && <Muted>{t("admin.forceHttpsNoTls")}</Muted>}
    </>
  );
}

/** Settings > Security: keys and how the server talks, then the long lists. */
export default function SecurityPlace() {
  const { t } = useTranslation();
  const { isAdmin } = useSettings();
  const { has } = usePermissions();
  const [userId, setUserId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!isAdmin) return;
    getUserInfo()
      .then((info) => setUserId(info.userId))
      .catch(() => {});
  }, [isAdmin]);

  return (
    <PlaceBody>
      {isAdmin && userId && <WaitingChanges userId={userId} />}
      {isAdmin && (
        <>
          {userId && <ServerApiKeys userId={userId} />}
          <Tls />
          <Block title={t("settings.security.server")}>
            <ForceHttps />
            <ServerSwitch
              id="security.trustHostKeys"
              label={t("admin.hostKeyTrust")}
              hint={t("admin.hostKeyTrustDesc")}
              load={() =>
                getHostKeyPolicy().then((state) => state.trustOnFirstUse)
              }
              save={(on) => updateHostKeyPolicy(on)}
            />
            <Advanced>
              <ServerSwitch
                id="security.credentialStorage"
                label={t("admin.credentialStorage")}
                hint={t("admin.credentialStorageDesc")}
                fallback
                load={() =>
                  getCredentialStorage().then((state) => state.enabled)
                }
                save={(on) => updateCredentialStorage(on)}
              />
              <AdminWaitMinutes />
              <AllowedAddresses />
              <ScanPublic />
              <KeyRotation />
            </Advanced>
          </Block>
          <PlaceFields place="security" />
        </>
      )}
      {(isAdmin || has("admin.sessions.manage")) && <Sessions />}
      {(isAdmin || has("admin.audit.view")) && <AuditLog />}
      {isAdmin && <AuditForwarding />}
    </PlaceBody>
  );
}
