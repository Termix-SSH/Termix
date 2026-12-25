import type { Protocol, RemoteHostLogin } from "./host-remote";

export function needsRdpCredentialPrompt({
  protocol,
  rdpAuthType,
  authOverrides,
}: {
  protocol: Protocol;
  rdpAuthType?: string;
  authOverrides?: RemoteHostLogin["authOverrides"];
}): boolean {
  return (
    protocol === "rdp" &&
    rdpAuthType === "none" &&
    !authOverrides?.rdp?.credentialId
  );
}
