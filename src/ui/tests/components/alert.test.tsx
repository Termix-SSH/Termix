import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Alert, AlertDescription, AlertTitle } from "@/components/alert";

it("renders the supplied alert title, description and custom children", () => {
  render(
    <Alert variant="destructive" aria-label="Connection">
      <AlertTitle>Disconnected</AlertTitle>
      <AlertDescription>Retry the connection</AlertDescription>
      <button>Retry</button>
    </Alert>,
  );
  const alert = screen.getByRole("alert", { name: "Connection" });
  expect(alert.textContent).toContain("Disconnected");
  expect(alert.textContent).toContain("Retry the connection");
  expect(alert.contains(screen.getByRole("button", { name: "Retry" }))).toBe(
    true,
  );
});
