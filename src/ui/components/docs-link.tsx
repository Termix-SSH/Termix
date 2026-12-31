import { QuestionIcon } from "@/components/icons";
import { buttonVariants } from "@/components/button-variants";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { docsUrl, type DocsPage } from "@/lib/docs";
import { cn } from "@/lib/utils";
import { usePluginScope } from "@/contexts/plugin-scope";
import { usePluginDocsUrl } from "@/components/use-plugin-docs-url";

interface DocsLinkProps {
  /** A core docs page. */
  core?: DocsPage;
  /**
   * A page of the current plugin's docs, like "setup". Inside a plugin this
   * resolves against its manifest docs link; "" is its main page.
   */
  page?: string;
  anchor?: string;
  /** A full URL, used as is. */
  href?: string | null;
  /**
   * "icon" is the small help button for headers, the default. "text" is a
   * link inside a sentence; giving children picks it.
   */
  variant?: "text" | "icon";
  /** The icon's tooltip. Defaults to "Docs". */
  label?: string;
  children?: ReactNode;
  className?: string;
}

/**
 * The one way the app links to docs. Renders nothing when there is nowhere
 * to go, like a community plugin with no docs link.
 */
export function DocsLink({
  core,
  page,
  anchor,
  href,
  variant,
  label,
  children,
  className,
}: DocsLinkProps) {
  const { t } = useTranslation();
  const pluginId = usePluginScope();
  const pluginUrl = usePluginDocsUrl(
    page !== undefined ? pluginId : null,
    page,
    anchor,
  );
  const url =
    href ?? (core ? withAnchor(docsUrl(core), anchor) : null) ?? pluginUrl;
  if (!url) return null;

  const text = label ?? t("common.docs");
  if ((variant ?? (children ? "text" : "icon")) === "icon") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={text}
            data-slot="docs-link"
            className={cn(
              buttonVariants({ variant: "ghost", size: "icon" }),
              className,
            )}
          >
            <QuestionIcon aria-hidden="true" />
          </a>
        </TooltipTrigger>
        <TooltipContent>{text}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("shrink-0 text-small text-link hover:underline", className)}
    >
      {children ?? text}
    </a>
  );
}

function withAnchor(url: string, anchor?: string): string {
  if (!anchor) return url;
  return `${url.split("#")[0]}#${anchor.replace(/^#/, "")}`;
}
