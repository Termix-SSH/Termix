import { useCallback, useEffect, useState } from "react";
import { usePluginApi } from "@/app-api";

/** Whether to show the line about the removed gateways, and how to hide it. */
export function useGatewayNotice(): { show: boolean; dismiss: () => void } {
  const api = usePluginApi();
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
  const dismiss = useCallback(() => {
    void api
      .post("/gateway-notice")
      .then(() => setShow(false))
      .catch(() => {});
  }, [api]);
  return { show, dismiss };
}
