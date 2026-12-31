import { isAxiosError } from "axios";
import { ApiError, authApi } from "@/api/client";

export type LoginKind = "password" | "key";

export interface PlanHost {
  id: number;
  name: string;
  address: string;
  username: string;
  /** Why it can't be changed. */
  block: string | null;
  /** Other entries for the same account, changed together. */
  with: number[];
  /** 0 goes first. A jump host comes after the hosts behind it. */
  turn: number;
}

export interface LoginChangePlan {
  credentialId: number;
  name: string;
  kind: LoginKind;
  block: string | null;
  changeId: string | null;
  hosts: PlanHost[];
  others: number;
}

export interface HostLook {
  reason: string | null;
  warnings: string[];
}

export interface LoginChangeHost {
  hostId: number;
  name: string;
  state: "waiting" | "changing" | "removing" | "done" | "kept" | "unsure";
  reason: string | null;
}

export interface LoginChange {
  id: string;
  credentialId: number;
  name: string;
  kind: LoginKind;
  status: "running" | "interrupted" | "ended";
  phase: "moving" | "swapped" | "apart";
  startedAt: string;
  endedAt: string | null;
  newCredentialId: number | null;
  oldCredentialId: number | null;
  hosts: LoginChangeHost[];
}

export type NewLogin =
  | { kind: "password"; password: string }
  | { kind: "key"; generate: true }
  | { kind: "key"; privateKey: string; keyPassword?: string };

/** Sent with a request when the server wants to know it is really you. */
export interface Proof {
  currentPassword?: string;
}

/** Keeps the server's code, which says what to tell the person. */
async function ask<T>(work: Promise<{ data: T }>): Promise<T> {
  try {
    return (await work).data;
  } catch (error) {
    if (!isAxiosError(error)) throw error;
    const body = error.response?.data as
      { error?: string; code?: string } | undefined;
    throw new ApiError(
      body?.error ?? error.message,
      error.response?.status,
      body?.code,
    );
  }
}

const changePath = (id: string) =>
  `/credentials/changes/${encodeURIComponent(id)}`;

export const getLoginChangePlan = (credentialId: number, kind?: LoginKind) =>
  ask(
    authApi.get<LoginChangePlan>(`/credentials/${credentialId}/change`, {
      params: { kind },
    }),
  );

export const lookAtLoginHost = (
  credentialId: number,
  hostId: number,
  kind: LoginKind,
) =>
  ask(
    authApi.post<HostLook>(
      `/credentials/${credentialId}/change/look/${hostId}`,
      { kind },
      // Signing in may take a while on a slow host.
      { timeout: 90_000 },
    ),
  );

export const startLoginChange = (
  credentialId: number,
  input: NewLogin & { hostIds: number[]; firstHostId?: number } & Proof,
) =>
  ask(authApi.post<LoginChange>(`/credentials/${credentialId}/change`, input));

export const getLoginChanges = () =>
  ask(authApi.get<LoginChange[]>("/credentials/changes"));

export const getLoginChange = (id: string) =>
  ask(authApi.get<LoginChange>(changePath(id)));

export const continueLoginChange = (id: string, proof: Proof) =>
  ask(authApi.post<LoginChange>(`${changePath(id)}/continue`, proof));

export const stopLoginChange = (id: string) =>
  ask(authApi.post(`${changePath(id)}/stop`));

export const finishLoginChange = (id: string, force: boolean) =>
  ask(authApi.post(`${changePath(id)}/finish`, { force }));
