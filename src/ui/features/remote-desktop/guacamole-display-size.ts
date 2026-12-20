const DEFAULT_RDP_DPI = 96;
const MAX_DEVICE_PIXEL_RATIO = 3;
const RDP_MIN_DIMENSION = 200;
const RDP_MAX_DIMENSION = 8192;

/**
 * Reads a guacamoleConfig display field. The UI stores these as strings, and
 * leaves them empty when the size should follow the browser window.
 */
export function readConfiguredDimension(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

interface GuacamoleDisplaySize {
  width: number;
  height: number;
  dpi?: number;
  pixelRatio: number;
}

/**
 * RDP renders at native pixels on HiDPI screens unless the host pins the
 * size or DPI. A pinned value is sent as entered, since older servers ignore
 * the DPI and would show a native-pixel desktop at half size.
 */
export function getGuacamoleDisplaySize(
  cssWidth: number,
  cssHeight: number,
  protocol: string | undefined,
  devicePixelRatio: number,
  configuredDpi?: number,
  configuredSize = false,
): GuacamoleDisplaySize {
  const isRdp = protocol === "rdp";
  const hasDpi =
    !!configuredDpi && Number.isFinite(configuredDpi) && configuredDpi > 0;
  const pixelRatio =
    isRdp && !hasDpi && !configuredSize
      ? Math.min(
          MAX_DEVICE_PIXEL_RATIO,
          Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1),
        )
      : 1;

  const rawWidth = Math.max(1, Math.round(cssWidth * pixelRatio));
  const rawHeight = Math.max(1, Math.round(cssHeight * pixelRatio));

  if (!isRdp) {
    return {
      width: rawWidth,
      height: rawHeight,
      pixelRatio,
    };
  }

  // MS-RDPBCGR / MS-RDPEDISP require monitor dimensions in [200, 8192] and an
  // even desktop width (GNOME Remote Desktop rejects odd widths on connect).
  const width =
    Math.max(RDP_MIN_DIMENSION, Math.min(RDP_MAX_DIMENSION, rawWidth)) & ~1;
  const height = Math.max(
    RDP_MIN_DIMENSION,
    Math.min(RDP_MAX_DIMENSION, rawHeight),
  );
  const baseDpi = hasDpi ? configuredDpi : DEFAULT_RDP_DPI;
  return { width, height, pixelRatio, dpi: Math.round(baseDpi * pixelRatio) };
}

/** About the width of a scrollbar, in CSS pixels. */
const SMALL_CHANGE_CSS_PX = 24;

/**
 * Whether a new size is only a scrollbar away from the last one sent. On some
 * touch screens a scrollbar shows and hides with each resize, so sending those
 * sizes keeps the session resizing forever.
 */
export function isSmallChange(
  previous: { width: number; height: number } | null,
  next: GuacamoleDisplaySize,
): boolean {
  if (!previous) return false;
  const slack = SMALL_CHANGE_CSS_PX * next.pixelRatio;
  return (
    Math.abs(previous.width - next.width) <= slack &&
    Math.abs(previous.height - next.height) <= slack
  );
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The pane's size for the first connect. A tab restored in the background
 * can still be display:none and read 0x0, and the window size would then
 * make the remote too tall, so it polls up to a second for a real size.
 * Timers, not animation frames, since those stall in hidden windows.
 * Null when the connect went stale while waiting.
 */
export async function measureWhenShown(
  element: () => HTMLElement | null,
  stale: () => boolean,
): Promise<{ width: number; height: number } | null> {
  const measure = () => {
    const rect = element()?.getBoundingClientRect();
    return { width: rect?.width || 0, height: rect?.height || 0 };
  };
  await sleep(0);
  if (stale()) return null;
  let size = measure();
  for (
    let attempt = 0;
    (size.width < 100 || size.height < 100) && attempt < 40;
    attempt++
  ) {
    await sleep(25);
    if (stale()) return null;
    size = measure();
  }
  if (size.width < 100 || size.height < 100) {
    return {
      width: window.innerWidth || 1280,
      height: window.innerHeight || 720,
    };
  }
  return size;
}
