import dynamicIconImports from "lucide-react/dynamicIconImports";

/** Lucide's file name to loader map. Big, so it loads on the first icon. */
export const iconLoaders = dynamicIconImports as unknown as Record<
  string,
  () => Promise<{ default: unknown }>
>;
