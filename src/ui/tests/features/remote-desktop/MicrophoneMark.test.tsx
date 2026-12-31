import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type Guacamole from "guacamole-common-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({ canUse: true }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/features/remote-desktop/microphone-capture", () => ({
  canUseMicrophone: () => page.canUse,
  startCapture: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";
import {
  MicrophoneButton,
  MicrophoneMark,
} from "@/features/remote-desktop/MicrophoneMark";
import {
  createSessionMicrophone,
  type SessionMicrophone,
  useSessionMicrophone,
} from "@/features/remote-desktop/session-microphone";

const NAME = "remoteDesktop.microphone.";
const config = { microphone: true };
const stop = vi.fn();
const capture = vi.fn();
let microphone: SessionMicrophone;

beforeEach(() => {
  page.canUse = true;
  capture.mockReset().mockResolvedValue({ setMuted: vi.fn(), stop });
  microphone = createSessionMicrophone(capture);
  microphone.attach({
    createAudioStream: () => ({ sendBlob: vi.fn(), sendEnd: vi.fn() }),
  } as unknown as Guacamole.Client);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const listen = () =>
  act(async () => {
    microphone.wanted(["44100", "2"]);
  });

const button = (props: object = {}) =>
  render(
    <MicrophoneButton
      microphone={microphone}
      protocol="rdp"
      config={config}
      position="top"
      {...props}
    />,
  );

describe("the microphone on the toolbar", () => {
  it("shows nothing until a program listens, then that it is on", async () => {
    button();
    expect(screen.queryByRole("button")).toBeNull();
    await listen();
    expect(screen.getByRole("button").textContent).toBe(`${NAME}live`);
  });

  it("mutes and unmutes", async () => {
    button();
    await listen();
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe(`${NAME}muted`);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe(`${NAME}live`);
  });

  it("says why it does not work over plain http", () => {
    page.canUse = false;
    button();
    fireEvent.click(screen.getByRole("button"));
    expect(toast.info).toHaveBeenCalledWith(`${NAME}insecure`);
    cleanup();
    // A host without the switch, or another protocol, says nothing.
    button({ config: {} });
    button({ protocol: "vnc" });
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the mark without a toolbar", () => {
  const mark = (toolbarShows: boolean) =>
    render(
      <MicrophoneMark
        microphone={microphone}
        protocol="rdp"
        config={config}
        hasToolbar={toolbarShows}
        floating={false}
        barHidden
        below={false}
      />,
    );

  it("shows it is on and mutes", async () => {
    mark(false);
    await listen();
    fireEvent.click(screen.getByRole("button", { name: `${NAME}live` }));
    expect(microphone.getState()).toBe("muted");
  });

  it("leaves it to the toolbar, but always says what went wrong", async () => {
    capture.mockRejectedValue(new DOMException("no", "NotAllowedError"));
    mark(true);
    await listen();
    expect(screen.queryByRole("button")).toBeNull();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(`${NAME}blocked`);
  });
});

it("turns off when the desktop app locks", () => {
  let lock = () => {};
  const off = vi.fn();
  vi.stubGlobal("electronAPI", {
    appLock: {
      onLocked: (callback: () => void) => {
        lock = callback;
        return off;
      },
    },
  });
  try {
    let made: SessionMicrophone | null = null;
    const Session = () => {
      made = useSessionMicrophone(null);
      return null;
    };
    const { unmount } = render(<Session />);
    made!.wanted(["8000", "1"]);
    lock();
    made!.wanted(["8000", "1"]);
    expect(made!.getState()).toBe("off");
    unmount();
    expect(off).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
