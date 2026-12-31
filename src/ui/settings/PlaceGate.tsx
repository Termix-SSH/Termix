import * as React from "react";
import { requestMark, whenRequestsSettle } from "@/api/pending-requests";
import { PlaceBody, PlaceLoading } from "./parts";

/**
 * Shows a place once what it asked the server for has answered, so its blocks
 * don't push each other down as they arrive.
 */
export function PlaceGate({ children }: { children: React.ReactNode }) {
  const [mark] = React.useState(requestMark);
  const [ready, setReady] = React.useState(false);

  React.useEffect(() => whenRequestsSettle(mark, () => setReady(true)), [mark]);

  return (
    <>
      {!ready && (
        <PlaceBody>
          <PlaceLoading />
        </PlaceBody>
      )}
      <div
        data-place-loading={ready ? undefined : ""}
        className={ready ? "contents" : "contents invisible"}
      >
        {children}
      </div>
    </>
  );
}
