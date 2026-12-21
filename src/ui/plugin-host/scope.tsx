/* eslint-disable react-refresh/only-export-components */
import {
  Component,
  createContext,
  isValidElement,
  Suspense,
  useContext,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { Puzzle } from "lucide-react";
import { scopeHostFields } from "./host-scope";
import { useTranslation } from "react-i18next";
import { pluginName } from "@/lib/plugin-i18n";
import { getPluginRecord } from "./plugin-store";
import { WRAPPED_ICON } from "@/plugin-frame/wire";
import { frameMetaOf, setFrameMeta } from "./frames/frame-meta";

const PluginScopeContext = createContext<string | null>(null);

/** The plugin whose component is rendering, or null in core UI. */
export function usePluginScope(): string | null {
  return useContext(PluginScopeContext);
}

function CrashNotice({
  pluginId,
  onRetry,
}: {
  pluginId: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const summary = getPluginRecord(pluginId)?.summary;
  const name = summary ? pluginName(t, summary) : pluginId;
  return (
    <div
      data-testid="plugin-crash"
      data-plugin={pluginId}
      className="flex flex-col items-center justify-center gap-2 p-4 text-center text-normal text-fg-dim"
    >
      <span>{t("plugins.runtime.crashed", { name })}</span>
      <button
        type="button"
        className="text-small underline underline-offset-2 hover:text-fg"
        onClick={onRetry}
      >
        {t("plugins.runtime.retry")}
      </button>
    </div>
  );
}

interface BoundaryProps {
  pluginId: string;
  children: ReactNode;
}

/** A plugin component that throws takes down itself, never the shell. */
class PluginErrorBoundary extends Component<BoundaryProps, { error: boolean }> {
  state = { error: false };

  static getDerivedStateFromError() {
    return { error: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      `[plugins] ${this.props.pluginId} crashed while rendering`,
      error,
      info.componentStack,
    );
  }

  render() {
    if (this.state.error) {
      return (
        <CrashNotice
          pluginId={this.props.pluginId}
          onRetry={() => this.setState({ error: false })}
        />
      );
    }
    return this.props.children;
  }
}

function PluginScope({
  pluginId,
  children,
}: {
  pluginId: string;
  children: ReactNode;
}) {
  return (
    <PluginScopeContext.Provider value={pluginId}>
      <PluginErrorBoundary pluginId={pluginId}>
        <Suspense fallback={null}>{children}</Suspense>
      </PluginErrorBoundary>
    </PluginScopeContext.Provider>
  );
}

/**
 * Wraps a plugin's component once, at registration, so every place the shell
 * renders it gets the plugin id for the SDK hooks and an error boundary,
 * without each call site having to remember.
 */
export function withPluginScope<P extends object>(
  pluginId: string,
  Inner: ComponentType<P>,
): ComponentType<P> {
  function Scoped(props: P) {
    return (
      <PluginScope pluginId={pluginId}>
        <Inner {...scopeHostFields(props, pluginId)} />
      </PluginScope>
    );
  }
  Scoped.displayName = `Plugin(${pluginId}:${Inner.displayName ?? Inner.name ?? "Component"})`;
  // A framed component keeps what says which frame it is, so a view placed
  // over another frame still opens that frame at the placeholder's size.
  const meta = frameMetaOf(Inner);
  if (meta) setFrameMeta(Scoped as never, meta);
  return Scoped;
}

/**
 * The plugin id for the hooks without the error boundary, for a component
 * whose caller handles a crash itself (a layout, which the repair view takes
 * over from).
 */
export function withPluginContext<P extends object>(
  pluginId: string,
  Inner: ComponentType<P>,
): ComponentType<P> {
  function Scoped(props: P) {
    return (
      <PluginScopeContext.Provider value={pluginId}>
        <Suspense fallback={null}>
          <Inner {...props} />
        </Suspense>
      </PluginScopeContext.Provider>
    );
  }
  Scoped.displayName = `Plugin(${pluginId}:${Inner.displayName ?? Inner.name ?? "Component"})`;
  return Scoped;
}

/** Renders nothing when a plugin's icon throws, instead of a crash notice. */
class IconBoundary extends Component<BoundaryProps, { error: boolean }> {
  state = { error: false };

  static getDerivedStateFromError() {
    return { error: true };
  }

  componentDidCatch(error: Error) {
    console.error(`[plugins] ${this.props.pluginId} icon failed`, error);
  }

  render() {
    return this.state.error ? null : this.props.children;
  }
}

/**
 * An icon as a component. A frame sends an element icon as an element, which
 * is drawn as is; anything that is not a component gets the plugin glyph, so a
 * layout never renders an undefined or object type.
 */
function iconComponent<P extends object>(
  pluginId: string,
  icon: unknown,
): ComponentType<P> {
  if (isValidElement(icon)) {
    const element = icon;
    return function ElementIcon() {
      return element;
    };
  }
  if (typeof icon === "function") return icon as ComponentType<P>;
  if (
    icon &&
    typeof icon === "object" &&
    typeof (icon as { $$typeof?: unknown }).$$typeof === "symbol"
  ) {
    return icon as ComponentType<P>;
  }
  console.warn(`[plugins] ${pluginId}: an icon is not a component`);
  return Puzzle as unknown as ComponentType<P>;
}

/** Wraps a required icon, with the plugin glyph when the plugin gave none. */
export function withRequiredIcon<P extends object>(
  pluginId: string,
  icon: ComponentType<P> | undefined,
): ComponentType<P> {
  if (!icon) console.warn(`[plugins] ${pluginId}: an item has no icon`);
  return withIconBoundary(
    pluginId,
    icon ?? (Puzzle as unknown as ComponentType<P>),
  ) as ComponentType<P>;
}

/**
 * A plugin icon the shell renders inline (rail, tab strip, host row). Small
 * enough that a broken one should just disappear, not take the row with it.
 */
export function withIconBoundary<P extends object>(
  pluginId: string,
  icon: ComponentType<P> | undefined,
): ComponentType<P> | undefined {
  if (!icon) return undefined;
  const Icon = iconComponent<P>(pluginId, icon);
  function SafeIcon(props: P) {
    return (
      <IconBoundary pluginId={pluginId}>
        <Icon {...props} />
      </IconBoundary>
    );
  }
  SafeIcon.displayName = `PluginIcon(${pluginId})`;
  // Frames get icons by name, so keep the real one reachable.
  (SafeIcon as unknown as Record<string, unknown>)[WRAPPED_ICON] = Icon;
  return SafeIcon;
}

/**
 * A plugin callback core calls while rendering, such as a host action's
 * label. A throw is logged and answered with `fallback`, so one plugin
 * cannot break the host list.
 */
export function guardCallback<A extends unknown[], R>(
  pluginId: string,
  fn: ((...args: A) => R) | undefined,
  fallback: R,
): ((...args: A) => R) | undefined {
  if (!fn) return undefined;
  return (...args: A) => {
    try {
      return fn(...args);
    } catch (error) {
      console.error(`[plugins] ${pluginId} callback failed`, error);
      return fallback;
    }
  };
}
