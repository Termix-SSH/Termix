import type { Channel, OutgoingAlert } from "./types.js";
import type { Severity } from "../../../../types/alerts/types.js";
import { JSON_HEADERS, isHttp, linkUrl, str, urlOf } from "./values.js";

const COLORS: Record<Severity, string> = {
  info: "#2f81f7",
  success: "#2da44e",
  warning: "#d29922",
  critical: "#da3633",
};
const RESOLVED_COLOR = "#2da44e";

/** What is sent, and what a body template can use as {{name}}. */
function bodyValues(alert: OutgoingAlert): Record<string, unknown> {
  const context = alert.context ?? {};
  return {
    title: alert.title,
    message: alert.body,
    severity: alert.severity,
    status: alert.resolved ? "resolved" : "firing",
    color: alert.resolved ? RESOLVED_COLOR : COLORS[alert.severity],
    category: alert.category,
    source: alert.source,
    link: linkUrl(alert),
    hostName: context.hostName,
    hostId: context.hostId,
    ruleName: context.sourceName ?? alert.title,
    ruleId: context.sourceId,
    triggerType: context.triggerType,
    value: context.value,
    threshold: context.threshold,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Fills {{name}} in a JSON body template. Values are escaped for a JSON
 * string, so they go inside quotes: "text": "{{title}}". Unknown names are
 * left empty.
 */
function renderTemplate(
  template: string,
  values: Record<string, unknown>,
): string {
  return template.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (_match, name) => {
    const value = values[name];
    if (value === undefined || value === null) return "";
    return JSON.stringify(String(value)).slice(1, -1);
  });
}

const SAMPLE_VALUES: Record<string, unknown> = {
  title: "Sample",
  message: "Sample",
  severity: "info",
  status: "firing",
  color: COLORS.info,
  category: "sample",
  source: "sample",
  link: "https://example.com",
  hostName: "host",
  hostId: 1,
  ruleName: "rule",
  ruleId: 1,
  triggerType: "sample",
  value: 1,
  threshold: 1,
  timestamp: new Date(0).toISOString(),
};

export const webhook: Channel = {
  secrets: ["url"],
  check(config) {
    if (!isHttp(config.url)) return "webhook config requires an http(s) url";
    const template = str(config.bodyTemplate);
    if (!template) return null;
    try {
      JSON.parse(renderTemplate(template, SAMPLE_VALUES));
      return null;
    } catch {
      return "webhook body template is not valid JSON";
    }
  },
  async send(config, alert, { post }) {
    const headers =
      config.headers && typeof config.headers === "object"
        ? (config.headers as Record<string, string>)
        : {};
    const template = str(config.bodyTemplate);
    const values = bodyValues(alert);
    await post(urlOf(config), {
      method: config.method === "PUT" ? "PUT" : "POST",
      headers: { ...JSON_HEADERS, ...headers },
      body: template
        ? renderTemplate(template, values)
        : JSON.stringify(values),
    });
  },
};
