import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { requestEnded, requestStarted } from "@/api/pending-requests";
import { PlaceGate } from "@/settings/PlaceGate";

let request: number;

function Block() {
  useEffect(() => {
    request = requestStarted();
  }, []);
  return <p>Sessions</p>;
}

const hidden = () =>
  screen.getByText("Sessions").closest("[data-place-loading]") !== null;

describe("PlaceGate", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps a place out of sight until its requests answer", async () => {
    render(
      <PlaceGate>
        <Block />
      </PlaceGate>,
    );
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(hidden()).toBe(true);
    await act(async () => {
      requestEnded(request);
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(hidden()).toBe(false);
  });
});
