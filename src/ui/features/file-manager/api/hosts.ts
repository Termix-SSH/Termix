import { listHosts } from "./client";
import type { SSHHost } from "../host-types";

export async function getSSHHosts(): Promise<SSHHost[]> {
  // The app hands out text ids, the file manager compares numbers.
  return (await listHosts()).map(
    (host) => ({ ...host, id: Number(host.id) }) as unknown as SSHHost,
  );
}
