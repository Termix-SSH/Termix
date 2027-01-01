import { toFixedNum } from "../util.js";

interface TemperatureSensor {
  label: string;
  celsius: number;
}

export interface TemperatureMetrics {
  source: "sysfs" | "sensors" | "sysctl" | "wmi" | "none";
  highestCelsius: number | null;
  sensors: TemperatureSensor[];
}

export function normalizeSensor(
  label: string,
  celsius: number,
): TemperatureSensor | null {
  const cleanLabel = label.trim().replace(/\s+/g, " ");
  if (!cleanLabel || !Number.isFinite(celsius)) return null;
  return {
    label: cleanLabel,
    celsius: toFixedNum(celsius, 1) ?? celsius,
  };
}

export function summarizeSensors(
  source: TemperatureMetrics["source"],
  sensors: TemperatureSensor[],
): TemperatureMetrics {
  const highest = sensors.reduce<number | null>(
    (max, sensor) =>
      max === null ? sensor.celsius : Math.max(max, sensor.celsius),
    null,
  );

  return {
    source: sensors.length > 0 ? source : "none",
    highestCelsius:
      highest === null ? null : (toFixedNum(highest, 1) ?? highest),
    sensors,
  };
}

export function parseSysfsThermalOutput(output: string): TemperatureSensor[] {
  return output
    .split("\n")
    .map((line) => {
      const [label, rawValue] = line.split("\t");
      const value = Number(rawValue);
      if (!label || !Number.isFinite(value)) return null;
      const celsius = Math.abs(value) >= 1000 ? value / 1000 : value;
      return normalizeSensor(label, celsius);
    })
    .filter((sensor): sensor is TemperatureSensor => sensor !== null);
}

export function parseSensorsOutput(output: string): TemperatureSensor[] {
  const seen = new Set<string>();
  const sensors: TemperatureSensor[] = [];
  let device = "";

  for (const line of output.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !line.startsWith(" ") && !trimmed.includes(":")) {
      device = trimmed;
      continue;
    }
    const match = line.match(
      /^\s*([^:\s][^:]*):\s*([+-]?\d+(?:\.\d+)?)\s*°?C\b/i,
    );
    if (!match) continue;

    const label = device ? `${device}: ${match[1]}` : match[1];
    const sensor = normalizeSensor(label, Number(match[2]));
    if (!sensor) continue;

    const key = `${sensor.label.toLowerCase()}:${sensor.celsius}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sensors.push(sensor);
  }

  return sensors;
}

/** The THERMAL section of a sample, or SENSORS where that is empty. */
export function readTemperature(
  text: Record<string, string>,
): TemperatureMetrics {
  const zones = parseSysfsThermalOutput(text.THERMAL ?? "");
  return zones.length > 0
    ? summarizeSensors("sysfs", zones)
    : summarizeSensors("sensors", parseSensorsOutput(text.SENSORS ?? ""));
}
