import { useEffect, useState } from "react";
import { usePluginApi, useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import { Button } from "@/plugin-host/sdk-ui";

export function GatewayNotice() {
  const api = usePluginApi();
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  useEffect(() => {
    let active = true;
    void api
      .get<{ show: boolean }>("/gateway-notice")
      .then(({ data }) => {
        if (active) setShow(data.show === true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [api]);
  if (!show) return null;
  return (
    <div className="flex items-center gap-2 text-sm">
      <span>{t("gatewayNotice.message")}</span>
      <Button
        variant="ghost"
        onClick={() =>
          void api
            .post("/gateway-notice")
            .then(() => setShow(false))
            .catch(() => {})
        }
      >
        {t("gatewayNotice.dismiss")}
      </Button>
    </div>
  );
}
