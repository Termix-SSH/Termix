import { render, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { OsLogo } from "@/components/os-logo";
import { OS_LOGO_IDS } from "@/components/os-logo-ids";
import { OS_LOGO_PATHS } from "@/components/os-logo-paths";

it("lists exactly the logos there are shapes for", () => {
  expect(OS_LOGO_IDS).toEqual(Object.keys(OS_LOGO_PATHS));
});

it("keeps the space and draws the shape once it loaded", async () => {
  const { container } = render(<OsLogo id="ubuntu" label="Ubuntu" />);
  expect(container.querySelector("[data-os-logo=ubuntu]")).not.toBeNull();
  await waitFor(() =>
    expect(container.querySelector("path")?.getAttribute("d")).toBe(
      OS_LOGO_PATHS.ubuntu,
    ),
  );
  // From then on a logo draws right away.
  const second = render(<OsLogo id="debian" />);
  expect(second.container.querySelector("path")?.getAttribute("d")).toBe(
    OS_LOGO_PATHS.debian,
  );
});

it("draws nothing for an OS without a logo", () => {
  const { container } = render(
    <>
      <OsLogo id={null} />
      <OsLogo id="plan9" />
      <OsLogo id="toString" />
    </>,
  );
  expect(container.innerHTML).toBe("");
});
