export interface MetricsHostConfig {
  id: number;
  name: string;
  ip: string;
  username: string;
  statusCheckEnabled?: boolean;
  pluginSettings?: Record<string, Record<string, unknown>>;
  authType?: string;
  port?: number;
  [key: string]: unknown;
}
