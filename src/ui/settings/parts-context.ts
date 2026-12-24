import type { DocsPage } from "@/lib/docs";
import * as React from "react";

/** The docs page of the open place, shown as a help icon in its header. */
export const PlaceDocsContext = React.createContext<{
  core?: DocsPage;
  href?: string | null;
} | null>(null);
