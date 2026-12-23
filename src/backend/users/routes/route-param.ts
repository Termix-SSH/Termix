import type { Request } from "express";

export function param(req: Request, name: string): string {
  const value = req.params[name];
  return String(Array.isArray(value) ? value[0] : value);
}
