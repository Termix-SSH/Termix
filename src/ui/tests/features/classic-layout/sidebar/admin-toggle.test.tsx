import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SettingRow } from "@/components/section-card";
import { AdminToggle } from "@/features/classic-layout/sidebar/AdminSettingsShared";

describe("AdminToggle", () => {
  it("has its own name outside a setting row", () => {
    render(<AdminToggle on label="Admin access" onToggle={() => {}} />);
    expect(screen.getByRole("switch", { name: "Admin access" })).toBeTruthy();
  });

  it("draws a switch inside a setting row", () => {
    render(
      <SettingRow label="Allow sign up">
        <AdminToggle on={false} onToggle={() => {}} />
      </SettingRow>,
    );
    expect(screen.getByRole("switch")).toBeTruthy();
  });
});
