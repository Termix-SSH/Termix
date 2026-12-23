/// <reference types="vite/client" />

declare module "*.svg?react" {
  import type { FC, SVGProps } from "react";
  const ReactComponent: FC<SVGProps<SVGSVGElement>>;
  export default ReactComponent;
}

// Core's English strings without the built-in features' parts
// (scripts/vite-locale-split.mjs).
declare module "virtual:termix-en" {
  const strings: Record<string, unknown>;
  export default strings;
}

declare module "virtual:termix-en-part/*" {
  const strings: Record<string, unknown>;
  export default strings;
}

declare module "virtual:termix-en-features" {
  const files: Record<
    string,
    () => Promise<{ default: Record<string, unknown> }>
  >;
  export default files;
}
