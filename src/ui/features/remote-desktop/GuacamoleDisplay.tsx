import {
  useEffect,
  useRef,
  useState,
  useImperativeHandle,
  forwardRef,
  useCallback,
} from "react";
import Guacamole from "guacamole-common-js";
import { bindAudioUnlock } from "./guacamole-audio";
import { displaySocket } from "./guacamole-display-socket.ts";
import { UploadIcon } from "@/components/icons";
import { DropHint } from "@/components/float-line";
import { Pane } from "@/components/pane";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import { createRemoteClipboard } from "./remote-clipboard";

import { watchTunnel, type TunnelWatch } from "./tunnel-watch";

import { anyErrorMessage } from "@/lib/error-message";
import { guacStateToStage } from "./guacamole-state.ts";
import {
  createClipboardSync,
  bindPasteCapture,
  readRemoteText,
  sendRemoteText,
} from "./guacamole-clipboard.ts";
import { NOTHING, type LocalPaste } from "./local-paste.ts";
import { bindMonitorInput } from "./monitor-input.ts";
import { MONITORS_ARGUMENT } from "./monitor-windows.ts";
import {
  PAGE_ARGUMENT,
  readSessionOptions,
  SessionClipboard,
} from "./session-clipboard.ts";
import { keepPicture, offerFiles, pasteInto } from "./session-paste.ts";
import {
  getGuacamoleDisplaySize,
  measureWhenShown,
} from "./guacamole-display-size.ts";
import type { TouchGestureGate } from "./guacamole-pointer.ts";
import { hasDraggedFiles } from "./guacamole-file-drop.ts";
import { useFileDrop } from "./guacamole-drop-hook.ts";
import { usePinchZoom } from "./guacamole-pinch-zoom.ts";
import { SoftKeyboardInput } from "./guacamole-soft-input.tsx";
import {
  saveIncomingFile,
  uploadFileToClient,
  type GuacamoleFileStreamClient,
} from "./guacamole-filesystem.ts";
import { clampGuacamoleZoom, stepGuacamoleZoom } from "./guacamole-zoom.ts";
import { createPressedKeyTracker } from "./guacamole-soft-keyboard.ts";
import { createRdpReadyGate } from "./guacamole-ready.ts";
import { systemKeyLock } from "./guacamole-meta-key.ts";
import { useKeyboardCapture } from "./guacamole-keyboard-capture.ts";
import { useFollowContainer } from "./guacamole-follow-container.ts";

import {
  RUSTDESK_DISPLAYS_ARGUMENT,
  readRustdeskDisplays,
} from "./rustdesk-video";
import { sendArgument } from "./guacamole-argument.ts";
import {
  readServerInstructions,
  VIEW_ONLY_OPCODE,
} from "./guacamole-display-instructions.ts";
import { bindDisplayInput, pointerSender } from "./guacamole-display-input.ts";
import { playVideoStreams } from "./guacamole-display-video.ts";

import type {
  GuacamoleDisplayHandle,
  GuacamoleDisplayProps,
} from "./guacamole-display-types.ts";

export type {
  GuacamoleDisplayHandle,
  GuacamoleTouchMode,
} from "./guacamole-display-types.ts";

/**
 * Shows only this window's monitor. The rest of the picture stays in place,
 * cut off, so the spots the pointer reports still count from its corner.
 */
function showPart(
  element: HTMLElement,
  whole: { width: number; height: number },
  part: { x: number; y: number; width: number; height: number },
  scale: number,
) {
  const isWhole = part.width === whole.width && part.height === whole.height;
  const right = whole.width - part.x - part.width;
  const bottom = whole.height - part.y - part.height;
  const { style } = element;
  // The element is in the middle of its parent, so half of what is cut off.
  style.left = isWhole ? "" : `${((right - part.x) / 2) * scale}px`;
  style.top = isWhole ? "" : `${((bottom - part.y) / 2) * scale}px`;
  style.flexShrink = isWhole ? "" : "0";
  style.clipPath = isWhole
    ? ""
    : `inset(${[part.y, right, bottom, part.x]
        .map((side) => `${side * scale}px`)
        .join(" ")})`;
}

export const GuacamoleDisplay = forwardRef<
  GuacamoleDisplayHandle,
  GuacamoleDisplayProps
>(function GuacamoleDisplay(
  {
    connectionConfig,
    isVisible,
    touchMode,
    allowUpload = false,
    onConnect,
    onDisconnect,
    onError,
    onFilesystem,
    onViewOnlyChange,
    onRecording,
    onGatewayQuestion,
    onDisplays,
    monitors,
    microphone,
    onCopiedFiles,
    onDropFiles,
    onDropUnavailable,
    onStageChange,
    onZoomChange,
    onLost,
    viewer,
  },
  ref,
) {
  const { t } = useTranslation();
  const sessionProtocol = connectionConfig.protocol ?? connectionConfig.type;
  // Fixed dimensions or an RDP resize opt-out keep the initial resolution.
  const hasConfiguredSize =
    connectionConfig.width != null && connectionConfig.height != null;
  const followsContainer =
    // Someone watching another person's session never resizes it.
    !viewer &&
    !hasConfiguredSize &&
    // A RustDesk device keeps its own screen size.
    sessionProtocol !== "rustdesk" &&
    !(sessionProtocol === "rdp" && connectionConfig.rdpAutoResize === false);
  const containerRef = useRef<HTMLDivElement>(null);
  const displayRef = useRef<HTMLDivElement>(null);
  const remoteClipboardRef = useRef<ReturnType<
    typeof createRemoteClipboard
  > | null>(null);
  const clipboardSyncRef = useRef(createClipboardSync());
  useEffect(() => {
    const clipboard = createRemoteClipboard(() =>
      toast.info(t("remoteDesktop.clipboardWaiting")),
    );
    remoteClipboardRef.current = clipboard;
    return () => {
      clipboard.dispose();
      remoteClipboardRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one clipboard for the life of the view
  }, []);
  const displayElementRef = useRef<HTMLElement | null>(null);
  const clientRef = useRef<Guacamole.Client | null>(null);
  const tunnelRef = useRef<Guacamole.WebSocketTunnel | null>(null);
  const onViewOnlyChangeRef = useRef(onViewOnlyChange);
  onViewOnlyChangeRef.current = onViewOnlyChange;
  const onRecordingRef = useRef(onRecording);
  onRecordingRef.current = onRecording;
  const onGatewayQuestionRef = useRef(onGatewayQuestion);
  onGatewayQuestionRef.current = onGatewayQuestion;
  const onDisplaysRef = useRef(onDisplays);
  onDisplaysRef.current = onDisplays;
  const onCopiedFilesRef = useRef(onCopiedFiles);
  onCopiedFilesRef.current = onCopiedFiles;
  /** Pictures and files, once the session said it takes them. */
  const sessionClipboardRef = useRef<SessionClipboard | null>(null);
  const videoRef = useRef<{ close(): void } | null>(null);
  const filesystemRef = useRef<Guacamole.Object | null>(null);
  // Held in a ref so tearing down the client can report the loss without
  // rebuilding the connect callback whenever the parent re-renders.
  const onFilesystemRef = useRef(onFilesystem);
  onFilesystemRef.current = onFilesystem;
  const onStageChangeRef = useRef(onStageChange);
  onStageChangeRef.current = onStageChange;
  const onLostRef = useRef(onLost);
  onLostRef.current = onLost;
  const tunnelWatchRef = useRef<TunnelWatch | null>(null);
  // Set once this client reached CONNECTED, so a close before that stays an error.
  const wasConnectedRef = useRef(false);
  const keyboardRef = useRef<Guacamole.Keyboard | null>(null);
  const unbindAudioRef = useRef<(() => void) | null>(null);
  const unbindPointerRef = useRef<(() => void) | null>(null);
  const unwatchAltRef = useRef<(() => void) | null>(null);
  const systemKeysRef = useRef(systemKeyLock());
  const scaleRef = useRef<number>(1);
  const sendMouseStateRef = useRef<
    ((state: Guacamole.Mouse.State) => void) | null
  >(null);
  const fitScaleRef = useRef<number>(1);
  const zoomRef = useRef<number>(1);
  const resizeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastSentSizeRef = useRef<{ width: number; height: number } | null>(
    null,
  );
  const hasKeyboardFocusRef = useRef(false);
  const softKeyboardRef = useRef<HTMLTextAreaElement>(null);
  // Special keys typed into the soft-keyboard textarea bypass
  // Guacamole.Keyboard, so track them to release on blur/hide/disconnect.
  const [softKeys] = useState(() =>
    createPressedKeyTracker((pressed, keysym) => {
      clientRef.current?.sendKeyEvent(pressed, keysym);
    }),
  );
  // Per connection: drops touch-emulator clicks around two-finger gestures.
  const touchGateRef = useRef<TouchGestureGate | null>(null);

  const sendSoftKeysyms = (keysyms: number[]) => {
    const client = clientRef.current;
    if (!client) return;
    for (const keysym of keysyms) {
      client.sendKeyEvent(1, keysym);
      client.sendKeyEvent(0, keysym);
    }
  };

  const sessionProtocolRef = useRef(sessionProtocol);
  sessionProtocolRef.current = sessionProtocol;
  const windowFocusedRef = useRef(
    typeof document === "undefined" ? true : document.hasFocus(),
  );
  const hasInitiatedRef = useRef(false);
  const isMountedRef = useRef(false);
  const isConnectingRef = useRef(false);
  // Bumped on unmount, so a connect still awaiting from an earlier mount
  // (React remounts in dev) stops instead of opening a second client.
  const connectGenerationRef = useRef(0);
  const [isReady, setIsReady] = useState(false);
  const [takesClipboardFiles, setTakesClipboardFiles] = useState(false);
  const [hasError, setHasError] = useState(false);
  // RDP can report the Guacamole-level CONNECTED
  // state from a single early sync before the actual RDP handshake with the
  // remote host has finished negotiating - a handshake that can then still
  // fail up to ~30s later. Waiting for a couple of real frame syncs before
  // announcing the connection avoids a black screen with no connecting UI
  // during that window; VNC/telnet fail before ever reaching CONNECTED, so
  // they are unaffected.
  const readyGateRef = useRef<ReturnType<typeof createRdpReadyGate> | null>(
    null,
  );

  const disconnectClient = useCallback(() => {
    // Release while clientRef still points at the client that got the presses.
    softKeys.releaseAll();
    // A held key repeats on a timer until the keyboard is reset.
    keyboardRef.current?.reset();
    keyboardRef.current = null;
    unbindPointerRef.current?.();
    unbindPointerRef.current = null;
    touchGateRef.current = null;
    unbindAudioRef.current?.();
    unbindAudioRef.current = null;
    unwatchAltRef.current?.();
    unwatchAltRef.current = null;
    videoRef.current?.close();
    videoRef.current = null;
    systemKeysRef.current(false);
    sessionClipboardRef.current?.close();
    sessionClipboardRef.current = null;
    setTakesClipboardFiles(false);
    const client = clientRef.current;
    if (client) monitors?.detach(client);
    if (client) microphone?.detach(client);
    clientRef.current = null;
    tunnelWatchRef.current?.stop();
    tunnelWatchRef.current = null;
    readyGateRef.current?.cancel();
    readyGateRef.current = null;
    isConnectingRef.current = false;
    if (filesystemRef.current) {
      filesystemRef.current = null;
      onFilesystemRef.current?.(null);
    }
    if (!client) return;

    try {
      client.disconnect();
    } catch (error) {
      console.warn("Failed to disconnect Guacamole client", error);
    }
  }, [softKeys, monitors, microphone]);

  const applyZoom = useCallback(
    (nextZoom: number): number => {
      const zoom = clampGuacamoleZoom(nextZoom);
      zoomRef.current = zoom;
      const display = clientRef.current?.getDisplay();
      if (display && displayRef.current) {
        const scale = fitScaleRef.current * zoom;
        scaleRef.current = scale;
        display.scale(scale);
        const whole = {
          width: display.getWidth(),
          height: display.getHeight(),
        };
        const part = monitors?.region("main") ?? { x: 0, y: 0, ...whole };
        displayRef.current.style.width = `${Math.floor(part.width * scale)}px`;
        displayRef.current.style.height = `${Math.floor(part.height * scale)}px`;
        showPart(display.getElement(), whole, part, scale);
      }
      // Only a zoomed in display needs scrolling. Fitted, a pixel of rounding
      // shows a scrollbar, which shrinks the fit, which hides it: a loop.
      if (containerRef.current) {
        containerRef.current.style.overflow = zoom > 1 ? "auto" : "hidden";
      }
      onZoomChange?.(zoom);
      return zoom;
    },
    [onZoomChange, monitors],
  );

  const pasteLocal = useCallback(
    (
      paste: LocalPaste,
      useInsert = false,
      pressed = keyboardRef.current?.pressed,
    ) => {
      const client = clientRef.current;
      if (!client) return;
      const target = {
        client,
        clipboard: sessionClipboardRef.current,
        sync: clipboardSyncRef.current,
        protocol: sessionProtocolRef.current,
        t,
      };
      void pasteInto(target, paste, pressed, useInsert);
    },
    [t],
  );

  useImperativeHandle(ref, () => ({
    disconnect: disconnectClient,
    isConnected: () => isReady && !hasError,
    paste: (paste) => {
      if (isReady && !hasError) {
        displayElementRef.current?.focus({ preventScroll: true });
        pasteLocal(
          typeof paste === "string" ? { ...NOTHING, text: paste } : paste,
        );
      }
    },
    readCopied: (copied) => (position, onBytes, signal) =>
      sessionClipboardRef.current?.read(copied, position, onBytes, signal) ??
      Promise.reject(new Error("The session is closed")),
    sendKey: (keysym: number, pressed: boolean) => {
      if (clientRef.current) {
        clientRef.current.sendKeyEvent(pressed ? 1 : 0, keysym);
      }
    },
    sendMouse: (x: number, y: number, buttonMask: number) => {
      if (clientRef.current) {
        clientRef.current.sendMouseState(
          new Guacamole.Mouse.State({
            x,
            y,
            left: !!(buttonMask & 1),
            middle: !!(buttonMask & 2),
            right: !!(buttonMask & 4),
          }),
        );
      }
    },
    setClipboard: (data: string) => {
      if (!clientRef.current) return;
      sendRemoteText(clientRef.current, data);
      clipboardSyncRef.current.note(data);
    },
    getFilesystem: () => filesystemRef.current,
    picture: () =>
      isReady && !hasError
        ? (clientRef.current?.getDisplay().flatten() ?? null)
        : null,
    uploadFile: (file: File) => {
      const client = clientRef.current;
      if (!client) return Promise.reject(new Error("RDP session is not ready"));
      return uploadFileToClient(
        client as unknown as GuacamoleFileStreamClient,
        file,
      );
    },
    zoomIn: () => applyZoom(stepGuacamoleZoom(zoomRef.current, 1)),
    zoomOut: () => applyZoom(stepGuacamoleZoom(zoomRef.current, -1)),
    resetZoom: () => applyZoom(1),
    setViewOnly: (on) => {
      tunnelRef.current?.sendMessage(VIEW_ONLY_OPCODE, on ? "1" : "0");
    },
    selectDisplay: (index) => {
      if (clientRef.current) {
        sendArgument(
          clientRef.current,
          RUSTDESK_DISPLAYS_ARGUMENT,
          String(index),
        );
      }
    },
    openSoftKeyboard: () => {
      const input = softKeyboardRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
    },
    closeSoftKeyboard: () => {
      softKeyboardRef.current?.blur();
    },
    isSoftKeyboardOpen: () =>
      softKeyboardRef.current != null &&
      document.activeElement === softKeyboardRef.current,
  }));

  const getWebSocketConnection = useCallback(
    async (containerWidth: number, containerHeight: number) => {
      try {
        return await displaySocket(
          connectionConfig,
          containerWidth,
          containerHeight,
          hasConfiguredSize,
          t("errors.remoteServerRequired"),
        );
      } catch (error) {
        onError?.(anyErrorMessage(error));
        return null;
      }
    },
    [connectionConfig, hasConfiguredSize, onError, t],
  );

  const refreshKeyboardHandlers = useKeyboardCapture(
    {
      keyboardRef,
      clientRef,
      displayElementRef,
      windowFocusedRef,
      hasKeyboardFocusRef,
      systemKeysRef,
      sessionProtocolRef,
      wasConnectedRef,
      tunnelWatchRef,
    },
    isVisible,
  );

  const rescaleDisplay = useCallback(
    (immediate: boolean = false) => {
      if (!clientRef.current || !containerRef.current) return;

      const performRescale = () => {
        if (!clientRef.current || !containerRef.current) return;

        const display = clientRef.current.getDisplay();
        const cWidth = containerRef.current.clientWidth;
        const cHeight = containerRef.current.clientHeight;
        const { width: displayWidth, height: displayHeight } = monitors?.region(
          "main",
        ) ?? {
          width: display.getWidth(),
          height: display.getHeight(),
        };

        if (
          displayWidth > 0 &&
          displayHeight > 0 &&
          cWidth > 0 &&
          cHeight > 0
        ) {
          fitScaleRef.current = Math.min(
            cWidth / displayWidth,
            cHeight / displayHeight,
          );
          applyZoom(zoomRef.current);
        }
      };

      if (immediate) {
        performRescale();
      } else {
        if (resizeTimeoutRef.current) {
          clearTimeout(resizeTimeoutRef.current);
        }
        resizeTimeoutRef.current = setTimeout(performRescale, 200);
      }
    },
    [applyZoom, monitors],
  );

  const connect = useCallback(async () => {
    if (isConnectingRef.current) return;
    isConnectingRef.current = true;
    const generation = ++connectGenerationRef.current;
    const stale = () =>
      !isMountedRef.current || generation !== connectGenerationRef.current;
    setIsReady(false);
    setHasError(false);
    readyGateRef.current?.cancel();
    readyGateRef.current = null;

    const measured = await measureWhenShown(() => containerRef.current, stale);
    if (!measured) {
      if (generation === connectGenerationRef.current) {
        isConnectingRef.current = false;
      }
      return;
    }
    const { width: containerWidth, height: containerHeight } = measured;

    const wsConnection = await getWebSocketConnection(
      containerWidth,
      containerHeight,
    );
    if (stale()) {
      if (generation === connectGenerationRef.current) {
        isConnectingRef.current = false;
      }
      return;
    }
    if (!wsConnection) {
      isConnectingRef.current = false;
      return;
    }

    const tunnel = new Guacamole.WebSocketTunnel(wsConnection.url);
    const client = new Guacamole.Client(tunnel);
    tunnelRef.current = tunnel;
    readServerInstructions(tunnel, {
      onViewOnly: (on) => {
        onViewOnlyChangeRef.current?.(on);
        microphone?.setViewOnly(on);
      },
      onRecording: (recording) => onRecordingRef.current?.(recording),
      onGatewayQuestion: (question) => onGatewayQuestionRef.current?.(question),
      onMicrophone: (args) => {
        if (clientRef.current === client) microphone?.wanted(args);
      },
      onSession: (text) => {
        if (!viewer) startOptions(text);
      },
      takenByClipboard: (opcode, args) =>
        sessionClipboardRef.current?.instruction(opcode, args) === true,
    });
    const pointer = pointerSender(client, monitors);
    // The built-in engine says what it can do once the session is up.
    const startOptions = (text: string) => {
      const options = readSessionOptions(text);
      if (!options || clientRef.current !== client) return;
      sessionClipboardRef.current?.close();
      sessionClipboardRef.current =
        options.clipboard &&
        new SessionClipboard(client, options.clipboard, {
          onFiles: (copied) => onCopiedFilesRef.current?.(copied),
          onRefused: (reason) =>
            toast.error(
              t(
                reason === "count"
                  ? "remoteDesktop.clipboard.tooManyOut"
                  : "remoteDesktop.clipboard.tooLargeOut",
              ),
            ),
          onPicture: (png) => {
            void keepPicture(png, clipboardSyncRef.current, t);
          },
        });
      setTakesClipboardFiles(!!options.clipboard?.filesIn);
      sendArgument(client, PAGE_ARGUMENT, "1");
      if (options.monitors < 2 || !followsContainer) return;
      monitors?.attach({
        client,
        max: options.monitors,
        dpi: connectionConfig.dpi,
        main: () => containerRef.current,
        send: (layout) => sendArgument(client, MONITORS_ARGUMENT, layout),
        onRegion: () => rescaleDisplay(true),
        bindInput: (element, id) =>
          bindMonitorInput(element, {
            client,
            protocol: "rdp",
            touchMode,
            onPointer: (state) => pointer.sendFromMonitor(element, id, state),
            onPaste: (paste, pressed, useInsert) =>
              pasteLocal(paste, useInsert, pressed),
            noteEdge: monitors.noteEdge,
          }),
      });
    };
    // Keys held on a previous client must be released there, not here.
    softKeys.releaseAll();
    clientRef.current = client;
    microphone?.attach(client);
    wasConnectedRef.current = false;
    // onLost starts the next connection, so this one's errors come too late.
    let lost = false;
    tunnelWatchRef.current?.stop();
    tunnelWatchRef.current = watchTunnel(tunnel, () => {
      if (!isMountedRef.current || clientRef.current !== client) return;
      if (!wasConnectedRef.current) return;
      setIsReady(false);
      lost = true;
      onLostRef.current?.();
    });

    const display = client.getDisplay();
    const displayElement = display.getElement();
    displayElementRef.current = displayElement;

    if (displayRef.current) {
      displayRef.current.replaceChildren(displayElement);
      // The clipboard stays with the owner of a shared session.
      if (!viewer) {
        const pasteCatcher = bindPasteCapture(
          displayElement,
          () => clientRef.current === client,
          pasteLocal,
        );
        displayRef.current.appendChild(pasteCatcher.element);
      }
    }

    unbindAudioRef.current?.();
    unbindAudioRef.current = bindAudioUnlock(displayElement, () =>
      Guacamole.AudioContextFactory.getAudioContext(),
    );

    displayElement.setAttribute("tabindex", "0");
    // Keys go to the remote computer, so a screen reader has to let them by.
    displayElement.setAttribute("role", "application");
    displayElement.setAttribute("aria-label", t("remoteDesktop.screen"));
    displayElement.dataset.takesKeys = "";
    displayElement.style.outline = "none";

    display.onresize = () => {
      if (!isMountedRef.current || clientRef.current !== client) return;
      rescaleDisplay(true);
      setIsReady(true);
    };

    const protocol = connectionConfig.protocol ?? connectionConfig.type;
    if (protocol === "telnet" && isMountedRef.current) {
      setIsReady(true);
    }

    const sendMouseState = (state: Guacamole.Mouse.State) => {
      // Hover-to-type: any forwarded mouse state (desktop move/wheel too)
      // gives the display keyboard focus, except while the soft-keyboard
      // textarea is focused. The Touchscreen emulator releases a tap from a
      // 250 ms timer, and refocusing then would dismiss the phone keyboard.
      if (document.activeElement !== softKeyboardRef.current) {
        displayElement.focus({ preventScroll: true });
      }
      const scale = scaleRef.current;
      pointer.send("main", state, { x: state.x / scale, y: state.y / scale });
    };

    // A view only guest has nothing to send.
    if (viewer !== "watch") {
      sendMouseStateRef.current = sendMouseState;
      unbindPointerRef.current?.();
      unwatchAltRef.current?.();
      const input = bindDisplayInput({
        element: displayElement,
        touchMode,
        monitors,
        sendMouseState,
        onFocusChange: (focused) => {
          hasKeyboardFocusRef.current = focused;
          refreshKeyboardHandlers();
        },
      });
      touchGateRef.current = input.touchGate;
      unbindPointerRef.current = input.unbindPointer;
      unwatchAltRef.current = input.unwatchAlt;
      keyboardRef.current = input.keyboard;
      refreshKeyboardHandlers();
    }

    client.onstatechange = (state: number) => {
      if (!isMountedRef.current || clientRef.current !== client) return;
      onStageChangeRef.current?.(guacStateToStage(state));
      switch (state) {
        case 0:
          break;
        case 1:
          break;
        case 2:
          break;
        case 3:
          isConnectingRef.current = false;
          wasConnectedRef.current = true;
          if (protocol !== "rdp") {
            setIsReady(true);
            onConnect?.();
          }
          // Preserve fixed dimensions and the initial Auto size when resizing is
          // disabled. Local scaling still fits the display into the container.
          if (followsContainer && containerRef.current) {
            const rect = containerRef.current.getBoundingClientRect();
            const size = getGuacamoleDisplaySize(
              rect.width,
              rect.height,
              protocol,
              window.devicePixelRatio,
              connectionConfig.dpi,
            );
            lastSentSizeRef.current = size;
            client.sendSize(size.width, size.height);
          }
          rescaleDisplay(false);
          break;
        case 4:
          break;
        case 5:
          isConnectingRef.current = false;
          setIsReady(false);
          setHasError(true);
          hasKeyboardFocusRef.current = false;
          refreshKeyboardHandlers();
          if (!lost) onError?.(t("remoteDesktop.connectionError"));
          onDisconnect?.();
          break;
      }
    };

    client.onerror = (error: Guacamole.Status) => {
      if (!isMountedRef.current || clientRef.current !== client) return;
      const anyErrorMessage =
        error.message || t("remoteDesktop.connectionError");
      setIsReady(false);
      setHasError(true);
      isConnectingRef.current = false;
      if (!lost) onError?.(anyErrorMessage);
    };

    if (protocol === "rdp") {
      const gate = createRdpReadyGate(() => {
        if (!isMountedRef.current || clientRef.current !== client) return;
        setIsReady(true);
        onConnect?.();
      });
      readyGateRef.current = gate;
      client.onsync = () => {
        if (!isMountedRef.current || clientRef.current !== client) return;
        gate.sync();
        monitors?.changed();
      };
    }

    if (!viewer)
      client.onclipboard = (stream, mimetype) => {
        if (sessionClipboardRef.current?.picture(stream, mimetype)) return;
        readRemoteText(stream, mimetype, (data) => {
          clipboardSyncRef.current.note(data);
          remoteClipboardRef.current?.copy(data);
        });
      };

    client.onaudio = (stream: Guacamole.InputStream, mimetype: string) => {
      return Guacamole.AudioPlayer.getInstance(stream, mimetype);
    };

    playVideoStreams({
      client,
      isCurrent: () => clientRef.current === client,
      player: videoRef,
      onFrame: () => {
        readyGateRef.current?.sync();
        monitors?.changed();
      },
      onUnsupported: () =>
        onError?.(t("remoteDesktop.rustdesk.videoUnsupported")),
    });

    client.onargv = (stream, _mimetype, name) => {
      if (name !== RUSTDESK_DISPLAYS_ARGUMENT) return;
      readRustdeskDisplays(stream, Guacamole.StringReader, (displays) => {
        if (clientRef.current === client) onDisplaysRef.current?.(displays);
      });
    };

    // The redirected drive, one filesystem object, or the copied files.
    client.onfilesystem = (filesystem, name) => {
      if (!isMountedRef.current || clientRef.current !== client) return;
      if (sessionClipboardRef.current?.filesystem(filesystem, name)) return;
      filesystemRef.current = filesystem;
      onFilesystemRef.current?.(filesystem);

      filesystem.onundefine = () => {
        if (filesystemRef.current !== filesystem) return;
        filesystemRef.current = null;
        onFilesystemRef.current?.(null);
      };
    };

    client.onfile = saveIncomingFile;

    try {
      client.connect(wsConnection.query);
    } catch (error) {
      isConnectingRef.current = false;
      if (!isMountedRef.current) return;
      setIsReady(false);
      setHasError(true);
      onError?.(anyErrorMessage(error, t("remoteDesktop.connectionError")));
    }
  }, [
    getWebSocketConnection,
    onConnect,
    onDisconnect,
    onError,
    refreshKeyboardHandlers,
    pasteLocal,
    rescaleDisplay,
    connectionConfig.protocol,
    connectionConfig.type,
    connectionConfig.dpi,
    followsContainer,
    viewer,
    touchMode,
    softKeys,
    monitors,
    microphone,
    t,
  ]);

  useEffect(() => {
    isMountedRef.current = true;

    if (isVisible && !hasInitiatedRef.current) {
      hasInitiatedRef.current = true;
      connect();
    }
  }, [isVisible, connect]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      hasInitiatedRef.current = false;
      isConnectingRef.current = false;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a request counter, not a node
      connectGenerationRef.current++;
      if (resizeTimeoutRef.current) {
        clearTimeout(resizeTimeoutRef.current);
      }
      disconnectClient();
      displayElementRef.current = null;
    };
  }, [disconnectClient]);

  useFollowContainer(
    {
      containerRef,
      clientRef,
      resizeTimeoutRef,
      isConnectingRef,
      lastSentSizeRef,
    },
    {
      followsContainer,
      protocol: sessionProtocol,
      dpi: connectionConfig.dpi,
    },
    rescaleDisplay,
  );

  const scrollRemote = useCallback(
    (step: -1 | 1, at: { x: number; y: number }) => {
      const rect = displayElementRef.current?.getBoundingClientRect();
      const send = sendMouseStateRef.current;
      if (!rect || !send) return;
      for (const turning of [true, false]) {
        send(
          new Guacamole.Mouse.State(
            at.x - rect.left,
            at.y - rect.top,
            false,
            false,
            false,
            turning && step < 0,
            turning && step > 0,
          ),
        );
      }
    },
    [],
  );

  usePinchZoom(
    { containerRef, displayElementRef, scaleRef, zoomRef, touchGateRef },
    sessionProtocol,
    isReady,
    applyZoom,
    scrollRemote,
  );

  const offerDropped = useCallback(
    (dropped: LocalPaste) => {
      void (async () => {
        const files = (await dropped.files?.()) ?? [];
        const target = {
          clipboard: sessionClipboardRef.current,
          sync: clipboardSyncRef.current,
          t,
        };
        if (await offerFiles(target, files)) {
          toast.success(t("remoteDesktop.clipboard.dropped"));
        }
      })();
    },
    [t],
  );
  const {
    takesFiles,
    isDraggingFiles,
    handleDragEnter,
    handleDragLeave,
    handleDrop,
  } = useFileDrop(
    allowUpload,
    onDropFiles,
    onDropUnavailable,
    takesClipboardFiles ? offerDropped : null,
  );

  return (
    <Pane
      ref={containerRef}
      className="absolute inset-0 overflow-hidden"
      onDragEnter={handleDragEnter}
      onDragOver={(event) => {
        if (hasDraggedFiles(event.dataTransfer.types)) event.preventDefault();
      }}
      onDragLeave={takesFiles ? handleDragLeave : undefined}
      onDrop={handleDrop}
    >
      <div
        ref={displayRef}
        // The remote screen is not ours to mirror.
        dir="ltr"
        className="relative flex min-h-full min-w-full items-center justify-center overflow-hidden"
        style={{
          // Without its own pointer to move, a watcher keeps the normal one.
          cursor: isReady && viewer !== "watch" ? "none" : "default",
          visibility: isReady ? "visible" : "hidden",
        }}
      />

      <SoftKeyboardInput
        inputRef={softKeyboardRef}
        softKeys={softKeys}
        send={sendSoftKeysyms}
        hasClient={() => clientRef.current != null}
      />

      {isDraggingFiles && (
        <DropHint>
          <UploadIcon />
          {t(
            allowUpload
              ? "remoteDesktop.files.dropToUpload"
              : "remoteDesktop.clipboard.dropHint",
          )}
        </DropHint>
      )}
    </Pane>
  );
});
