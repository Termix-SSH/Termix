/**
 * Another plugin's part, drawn where it sits. In the page that is just the
 * component. Inside a plugin frame it is a placeholder: the shell draws the
 * other plugin's own view over it, clipped to this frame.
 */

import {
  createContext,
  useContext,
  type ComponentType,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { foreignTargetOf, getForeignRuntime } from "@/registry/foreign-runtime";
import { useForeignOccluder } from "@/components/foreign/use-foreign-occluder";

const InteractiveContext = createContext(true);

/**
 * Foreign views inside take no clicks while `interactive` is false, so an
 * edit mode can drag and resize the boxes around them.
 */
export function ForeignInteractive({
  interactive,
  children,
}: {
  interactive: boolean;
  children?: ReactNode;
}) {
  return (
    <InteractiveContext.Provider value={interactive}>
      {children}
    </InteractiveContext.Provider>
  );
}

interface ForeignSlotProps {
  /** A component from useSlotContributions, useExtensions or usePluginComponent. */
  of: ComponentType<Record<string, unknown>> | undefined;
  props?: Record<string, unknown>;
  /** False while the view should let clicks through (an edit mode). */
  interactive?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function ForeignSlot({
  of,
  props,
  interactive,
  className,
  style,
}: ForeignSlotProps) {
  const inherited = useContext(InteractiveContext);
  const runtime = getForeignRuntime();
  const target = foreignTargetOf(of);
  if (!of) return null;
  if (runtime && target) {
    const Placeholder = runtime.Placeholder;
    return (
      <Placeholder
        target={target}
        props={props ?? {}}
        interactive={inherited && interactive !== false}
        className={className}
        style={style}
      />
    );
  }
  const Component = of;
  return <Component {...(props ?? {})} />;
}

/** A box that hides other plugins' views under it while it is mounted. */
export function ForeignOccluder(props: HTMLAttributes<HTMLDivElement>) {
  const ref = useForeignOccluder<HTMLDivElement>();
  return <div ref={ref} {...props} />;
}
