/**
 * How alert sources tell the hub about a trouble and its end. An alert carries
 * `context.problemKey`, its recovery `context.resolvesKey` with the same value.
 * A trouble that ends without an alert is announced on this topic.
 */
export const TOPIC_PROBLEM_RESOLVED = "plugin.alerts.problem_resolved";
