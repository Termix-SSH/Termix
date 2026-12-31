import type { FrontendModule } from "@/app-api";

type FeatureFrontends = Record<string, () => Promise<FrontendModule>>;

let frontends: FeatureFrontends = {};

/** `src/ui/features/index.ts` hands over the list when the page starts. */
export function provideFeatureFrontends(list: FeatureFrontends): void {
  frontends = list;
}

export function hasFeatureFrontend(id: string): boolean {
  return Object.hasOwn(frontends, id);
}

export function importFeatureFrontend(id: string): Promise<FrontendModule> {
  if (!hasFeatureFrontend(id)) {
    return Promise.reject(new Error(`No built-in feature ${id}`));
  }
  return frontends[id]();
}
