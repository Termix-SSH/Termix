/** Connection parameters by Guacamole's names, with typed reads. */

export class Settings {
  constructor(private readonly values: Record<string, string>) {}

  get(name: string, fallback = ""): string {
    const value = this.values[name];
    return value === undefined || value === null ? fallback : String(value);
  }

  has(name: string): boolean {
    return this.get(name) !== "";
  }

  bool(name: string, fallback = false): boolean {
    const value = this.get(name).toLowerCase();
    if (value === "") return fallback;
    return value === "true" || value === "1" || value === "yes";
  }

  int(name: string, fallback: number): number {
    const value = Number.parseInt(this.get(name), 10);
    return Number.isFinite(value) ? value : fallback;
  }
}
