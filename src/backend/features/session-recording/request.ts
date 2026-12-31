import type { Request } from "express";

// Recordings are evidence about a host, so only admins delete them.
export const DELETE_PERMISSION = "admin.plugins.manage";

export const userIdOf = (req: Request) =>
  (req as Request & { userId?: string }).userId ?? "";

export const positive = (value: unknown) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
};
