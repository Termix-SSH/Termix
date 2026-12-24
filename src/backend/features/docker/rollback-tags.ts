// Images kept so a container can go back to them carry a termix-rollback tag,
// which stops a prune from removing them.
import { createHash } from "node:crypto";

const PREFIX = "termix-rollback/";

/** Podman writes the same tag with localhost/ in front. */
export function isKeptRef(repository: string): boolean {
  return repository.replace(/^localhost\//, "").startsWith(PREFIX);
}

/** The tag that keeps a container's old image. */
export function rollbackTag(container: string, imageId: string): string {
  const slug = container
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|(?<!-)-+$/g, "")
    .slice(0, 60);
  // Two names with the same slug must not share a tag.
  const hash = createHash("sha256").update(container).digest("hex").slice(0, 6);
  const short = imageId.replace(/^sha256:/, "").slice(0, 12);
  return `${PREFIX}${slug ? `${slug}-` : ""}${hash}:${short}`;
}

async function keptImages(
  run: (args: string) => Promise<string>,
): Promise<{ id: string; ref: string }[]> {
  const listed = await run(
    'image ls --format "{{.ID}}\\t{{.Repository}}:{{.Tag}}"',
  );
  return listed
    .split(/\r?\n/)
    .map((line) => line.trim().split("\t"))
    .filter(([id, ref]) => id && ref && isKeptRef(ref))
    .map(([id, ref]) => ({ id: id.replace(/^sha256:/, "").slice(0, 12), ref }));
}

export async function keptImageRefs(
  run: (args: string) => Promise<string>,
): Promise<string[]> {
  return (await keptImages(run)).map((image) => image.ref);
}

export async function keptImageIds(
  run: (args: string) => Promise<string>,
): Promise<Set<string>> {
  return new Set((await keptImages(run)).map((image) => image.id));
}
