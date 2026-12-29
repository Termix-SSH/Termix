import { Component, Suspense, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { hasFeatureFrontend } from "@/registry/feature-frontends";
import { pluginName } from "@/lib/plugin-i18n";
import { getPluginRecord } from "@/registry/plugin-store";
import { PluginScopeContext } from "@/contexts/plugin-scope";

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
      <span>
        {hasFeatureFrontend(pluginId)
          ? t("plugins.runtime.crashedBuiltIn")
          : t("plugins.runtime.crashed", { name })}
      </span>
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
  override state = { error: false };

  static getDerivedStateFromError() {
    return { error: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      `[plugins] ${this.props.pluginId} crashed while rendering`,
      error,
      info.componentStack,
    );
  }

  override render() {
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

export function PluginScope({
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

/** Renders nothing when a plugin's icon throws, instead of a crash notice. */
export class IconBoundary extends Component<BoundaryProps, { error: boolean }> {
  override state = { error: false };

  static getDerivedStateFromError() {
    return { error: true };
  }

  override componentDidCatch(error: Error) {
    console.error(`[plugins] ${this.props.pluginId} icon failed`, error);
  }

  override render() {
    return this.state.error ? null : this.props.children;
  }
}
