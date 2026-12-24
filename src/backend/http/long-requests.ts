import type http from "node:http";
import type https from "node:https";

/** The same as the proxy timeouts in docker/nginx.conf. */
const DAY_MS = 24 * 60 * 60_000;

/**
 * Node cuts a request whose body takes more than 5 minutes, which ends big or
 * slow uploads halfway. The limit on headers stays, so a client that never
 * finishes asking is still dropped.
 */
export function allowLongRequests(server: http.Server | https.Server): void {
  server.requestTimeout = DAY_MS;
  server.headersTimeout = 60_000;
}
