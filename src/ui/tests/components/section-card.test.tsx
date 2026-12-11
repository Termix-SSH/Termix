import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Input } from "@/components/input";
import { FakeSwitch, SettingRow } from "@/components/section-card";

describe("FakeSwitch", () => {
  it("takes its name from the setting row around it", () => {
    render(
      <SettingRow label="Enable tunnels">
        <FakeSwitch />
      </SettingRow>,
    );
    expect(screen.getByRole("switch", { name: "Enable tunnels" })).toBeTruthy();
  });

  it("prefers its own label", () => {
    render(
      <SettingRow label="Row">
        <FakeSwitch aria-label="Own name" />
      </SettingRow>,
    );
    expect(screen.getByRole("switch", { name: "Own name" })).toBeTruthy();
  });
});

describe("Input", () => {
  it("takes its name from the setting row around it", () => {
    render(
      <SettingRow label="Check interval">
        <Input type="number" />
      </SettingRow>,
    );
    expect(
      screen.getByRole("spinbutton", { name: "Check interval" }),
    ).toBeTruthy();
  });

  it("keeps its own label", () => {
    render(
      <SettingRow label="Row">
        <label htmlFor="port">Port</label>
        <Input id="port" />
        <Input aria-label="Own name" />
      </SettingRow>,
    );
    expect(screen.getByRole("textbox", { name: "Port" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Own name" })).toBeTruthy();
  });
});
