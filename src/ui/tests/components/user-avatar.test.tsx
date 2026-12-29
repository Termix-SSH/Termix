import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const api = vi.hoisted(() => ({
  getUserPictures: vi.fn(),
  getUserPicture: vi.fn(),
  setUserPictureShown: vi.fn(),
}));
const events = vi.hoisted(() => ({
  handlers: new Map<string, () => void>(),
}));

vi.mock("@/api/user-pictures-api", () => api);
vi.mock("@/api/user-events", () => ({
  userEventsClient: () => ({
    on: (name: string, handler: () => void) =>
      events.handlers.set(name, handler),
    onStatus: () => () => {},
  }),
}));

import { UserAvatar } from "@/components/user-avatar";
import { forgetUserPictures } from "@/lib/user-pictures";

const image = () => document.querySelector("img");

beforeEach(() => {
  let made = 0;
  URL.createObjectURL = vi.fn(() => `blob:picture-${++made}`);
  URL.revokeObjectURL = vi.fn();
  api.getUserPictures.mockResolvedValue({
    userId: "u1",
    shown: true,
    pictures: { u1: "a" },
  });
  api.getUserPicture.mockResolvedValue(new Blob(["x"]));
});

afterEach(() => {
  cleanup();
  forgetUserPictures();
  vi.clearAllMocks();
});

describe("UserAvatar", () => {
  it("shows the signed in user's picture from this server", async () => {
    render(<UserAvatar />);
    await waitFor(() => expect(image()?.src).toBe("blob:picture-1"));
    expect(api.getUserPicture).toHaveBeenCalledWith("u1", "a");
  });

  it("keeps the icon for a user without one, and for no user", async () => {
    render(
      <>
        <UserAvatar userId="u2" />
        <UserAvatar userId={null} />
      </>,
    );
    await act(async () => {});
    expect(image()).toBeNull();
    expect(document.querySelectorAll("svg")).toHaveLength(2);
    expect(api.getUserPicture).not.toHaveBeenCalled();
  });

  it("follows a change told by the server", async () => {
    render(<UserAvatar />);
    await waitFor(() => expect(image()).not.toBeNull());

    api.getUserPictures.mockResolvedValue({
      userId: "u1",
      shown: false,
      pictures: {},
    });
    await act(async () => events.handlers.get("profile-picture")?.());
    expect(image()).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    fireEvent(window, new Event("termix:logout"));
  });
});
