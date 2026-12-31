/// <reference types="vite/client" />

declare module "*.svg?react" {
  import type { FC, SVGProps } from "react";
  const ReactComponent: FC<SVGProps<SVGSVGElement>>;
  export default ReactComponent;
}

// English strings (scripts/vite-locale-split.mjs).
declare module "virtual:termix-en" {
  const strings: Record<string, unknown>;
  export default strings;
}

declare module "virtual:termix-en-later" {
  const load: () => Promise<unknown>;
  export default load;
}

declare module "virtual:termix-en-features" {
  const files: Record<
    string,
    () => Promise<{ default: Record<string, unknown> }>
  >;
  export default files;
}
