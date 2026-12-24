import bcrypt from "bcryptjs";

/** What can't run on Node's own threads, so it blocks whoever calls it. */
export type SlowPasswordJob =
  | { kind: "bcrypt"; password: string; stored: string }
  | {
      kind: "argon2id";
      password: string;
      salt: Uint8Array;
      memory: number;
      passes: number;
      parallelism: number;
      length: number;
    };

export async function runSlowPasswordJob(
  job: SlowPasswordJob,
): Promise<boolean | Uint8Array> {
  if (job.kind === "bcrypt") return bcrypt.compare(job.password, job.stored);
  const { argon2id } = await import("hash-wasm");
  return argon2id({
    password: job.password,
    salt: job.salt,
    memorySize: job.memory,
    iterations: job.passes,
    parallelism: job.parallelism,
    hashLength: job.length,
    outputType: "binary",
  });
}
