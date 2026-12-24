/** What a session was opened with. The server can't name a script or a tool. */
export function sessionDevice(
  deviceInfo: string | undefined,
  t: (key: string) => string,
): string | undefined {
  return deviceInfo?.startsWith("Unknown Browser")
    ? t("admin.sessionOtherClient")
    : deviceInfo;
}
