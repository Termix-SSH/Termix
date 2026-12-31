// Which registry login a pull uses: one typed or picked for it, or the
// credential saved for that registry on this host.
import { canRevealCredential } from "../../hosts/usable-credential.js";
import { shellQuote } from "../../hosts/scripts/index.js";
import type { FeatureContext } from "../types.js";
import { containerCommand } from "./docker-cli.js";
import {
  loginScript,
  normalizeRegistry,
  registryOf,
  type RegistryLogin,
} from "./registry.js";
import type { DockerSession } from "./sessions.js";
import { runCommand, runScript } from "./stack-io.js";

/** What a request says about the login to use. */
export interface LoginChoice {
  credentialId?: number;
  username?: string;
  password?: string;
  /** Save the picked credential for this registry on this host. */
  remember?: boolean;
  /** Leave the host logged in afterwards. */
  keep?: boolean;
}

type Saved = Record<string, number>;

export class LoginError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function parseLoginChoice(body: unknown): LoginChoice | null {
  if (!body || typeof body !== "object") return null;
  const source = body as Record<string, unknown>;
  const credentialId = Number(source.credentialId);
  if (Number.isInteger(credentialId) && credentialId > 0) {
    return {
      credentialId,
      remember: source.remember === true,
      keep: source.keep === true,
    };
  }
  const username =
    typeof source.username === "string" ? source.username.trim() : "";
  const password = typeof source.password === "string" ? source.password : "";
  if (!username && !password) return null;
  return { username, password, keep: source.keep === true };
}

const keyOf = (userId: string, hostId: number) =>
  `registry:${userId}:${hostId}`;

export async function savedLogins(
  ctx: FeatureContext,
  userId: string,
  hostId: number,
): Promise<Saved> {
  const value = await ctx.kv.get(keyOf(userId, hostId));
  const out: Saved = {};
  if (!value || typeof value !== "object") return out;
  for (const [registry, id] of Object.entries(value)) {
    if (normalizeRegistry(registry) === registry && Number.isInteger(id)) {
      out[registry] = id as number;
    }
  }
  return out;
}

export async function saveLogin(
  ctx: FeatureContext,
  userId: string,
  hostId: number,
  registry: string,
  credentialId: number | null,
): Promise<void> {
  const saved = await savedLogins(ctx, userId, hostId);
  if (credentialId === null) delete saved[registry];
  else saved[registry] = credentialId;
  const key = keyOf(userId, hostId);
  if (Object.keys(saved).length === 0) await ctx.kv.delete(key);
  else await ctx.kv.set(key, saved);
}

/**
 * The username and password of a credential. A share that only allows
 * connecting is refused, since the password ends up on the host.
 */
async function credentialLogin(
  ctx: FeatureContext,
  userId: string,
  registry: string,
  credentialId: number,
): Promise<RegistryLogin> {
  if (!(await canRevealCredential(credentialId, userId))) {
    throw new LoginError("You can't use that credential here", 403);
  }
  const login = await ctx.credentials.resolveLogin(credentialId);
  if (!login?.username || !login.password) {
    throw new LoginError(
      "That credential needs a username and a password for a registry",
    );
  }
  return { registry, username: login.username, password: login.password };
}

/**
 * The logins for pulling these images. A choice applies to the first one's
 * registry; the rest use what is saved for the host.
 */
export async function loginsFor(
  ctx: FeatureContext,
  userId: string,
  hostId: number,
  registries: string[],
  choice: LoginChoice | null = null,
): Promise<RegistryLogin[]> {
  const saved = await savedLogins(ctx, userId, hostId);
  const out: RegistryLogin[] = [];
  for (const [index, registry] of [...new Set(registries)].entries()) {
    if (index === 0 && choice) {
      if (choice.credentialId) {
        out.push(
          await credentialLogin(ctx, userId, registry, choice.credentialId),
        );
        if (choice.remember) {
          await saveLogin(ctx, userId, hostId, registry, choice.credentialId);
        }
      } else {
        out.push({
          registry,
          username: choice.username ?? "",
          password: choice.password ?? "",
        });
      }
    } else if (saved[registry]) {
      out.push(await credentialLogin(ctx, userId, registry, saved[registry]));
    }
  }
  return out;
}

/** Every saved login of a host, for stacks that may pull from any of them. */
export async function allSavedLogins(
  ctx: FeatureContext,
  userId: string,
  hostId: number,
): Promise<RegistryLogin[]> {
  const saved = await savedLogins(ctx, userId, hostId);
  const out: RegistryLogin[] = [];
  for (const [registry, credentialId] of Object.entries(saved)) {
    // A credential deleted or unshared since is skipped, not an error.
    const login = await credentialLogin(
      ctx,
      userId,
      registry,
      credentialId,
    ).catch(() => null);
    if (login) out.push(login);
  }
  return out;
}

/** Runs commands after logging in, and returns their exit code and output. */
export function runWithLogins(
  session: Pick<DockerSession, "client" | "cli">,
  logins: RegistryLogin[],
  command: (env: string) => string,
  keep = false,
): Promise<{ code: number; output: string }> {
  // Without a login this is the same command as always.
  if (logins.length === 0) {
    const plain = command("");
    return runCommand(
      session,
      plain.endsWith("2>&1") ? plain : `${plain} 2>&1`,
    );
  }
  const login = loginScript(session.cli, logins, keep);
  return runScript(
    session,
    `${login.setup}${command(login.env)} 2>&1`,
    login.stdin,
  );
}

/** Pulls an image with the login for its registry, if there is one. */
export async function pullImage(
  ctx: FeatureContext,
  session: Pick<DockerSession, "client" | "cli" | "userId" | "hostId">,
  image: string,
  choice: LoginChoice | null = null,
): Promise<string> {
  const logins = await loginsFor(
    ctx,
    session.userId,
    session.hostId,
    [registryOf(image)],
    choice,
  );
  const result = await runWithLogins(
    session,
    logins,
    (env) =>
      containerCommand(session.cli, `pull ${shellQuote(image)}`, false, env),
    choice?.keep,
  );
  if (result.code !== 0) {
    throw Object.assign(new Error(result.output.trim() || "Pull failed"), {
      output: result.output,
    });
  }
  return result.output;
}
