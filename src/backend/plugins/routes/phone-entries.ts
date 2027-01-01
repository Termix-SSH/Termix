/**
 * Phone app 2.x shows its Actions screen and the server's key tools only when
 * these are listed. Since 27.1.0 both are part of Termix itself.
 */
const PHONE_CORE = [
  { id: "operations-center", name: "Operations Center" }, // plugin-id-ok: phone app 2.x checks this id
  { id: "credential-tools", name: "Credential Tools" }, // plugin-id-ok: phone app 2.x checks this id
];

export function withPhoneEntries<T extends { id: string }>(
  userAgent: string | undefined,
  plugins: T[],
) {
  if (!userAgent?.startsWith("Termix-Mobile")) return plugins;
  const core = PHONE_CORE.map((entry) => ({
    ...entry,
    version: "",
    enabled: true,
    state: "active",
    builtIn: true,
    contributes: null,
    dependencies: {},
    optionalDependencies: {},
  }));
  return [
    ...plugins.filter(({ id }) => !core.some((entry) => entry.id === id)),
    ...core,
  ];
}
