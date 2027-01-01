/** The alerts Termix sends itself. Each has a name under rules.kinds. */
const KNOWN_KINDS = [
  "acme-ssl.expiring",
  "acme-ssl.renewal_failed",
  "audit-tools.forward-failed",
  "audit-tools.forward-recovered",
  "docker.container_problem",
  "host-metrics.failed_logins",
  "host-metrics.health_failed",
  "host-metrics.health_recovered",
  "host-status.offline",
  "host-status.online",
  "hosts.key_changed",
  "import-export.backup_failed",
  "login-security.new_device",
  "session-recording.accessed",
  "session-recording.tampered",
  "ssh-terminal.program_message",
  "ssh-terminal.watch_rule",
  "sync.site-back",
  "sync.site-down",
  "termix.admin-change",
  "termix.admin-hold",
  "termix.audit-chain",
  "termix.backup",
  "termix.certificate",
  "termix.credential_due",
  "termix.disk-space",
  "termix.host_source_failed",
  "termix.plugin-revoked",
  "termix.plugin-update",
  "termix.update",
  "tunnels.tunnel_down",
  "web-endpoint.certificate",
];

export const isKnownKind = (category: string): boolean =>
  KNOWN_KINDS.includes(category);

const sourceOf = (category: string) =>
  category.slice(0, Math.max(0, category.indexOf(".")));

/**
 * The choices for "about": everything, then each source with its kinds. Kinds
 * a plugin sends are there once one arrived.
 */
export function matchOptions(categories: string[]): string[] {
  const kinds = [...new Set([...KNOWN_KINDS, ...categories])].sort();
  const sources = new Set(kinds.map(sourceOf).filter(Boolean));
  return [
    "*",
    ...[...sources].flatMap((source) => [
      `${source}.*`,
      ...kinds.filter((kind) => sourceOf(kind) === source),
    ]),
    ...kinds.filter((kind) => !sourceOf(kind)),
  ];
}
