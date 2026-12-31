import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SettingRow } from "@/settings/parts";
import { Switch } from "@/components/switch";

describe("AdminToggle", () => {
  it("has its own name outside a setting row", () => {
    render(
      <Switch checked aria-label="Admin access" onCheckedChange={() => {}} />,
    );
    expect(screen.getByRole("switch", { name: "Admin access" })).toBeTruthy();
  });

  it("draws a switch inside a setting row", () => {
    render(
      <SettingRow id="test" label="Allow sign up">
        <Switch checked={false} onCheckedChange={() => {}} />
      </SettingRow>,
    );
    expect(screen.getByRole("switch")).toBeTruthy();
  });
});
