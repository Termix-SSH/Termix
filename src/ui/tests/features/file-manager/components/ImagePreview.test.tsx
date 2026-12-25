import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImagePreview } from "@/features/file-manager/components/ImagePreview";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function show(natural: { width: number; height: number }) {
  const onSize = vi.fn();
  const onDownload = vi.fn();
  render(
    <ImagePreview
      content="AAAA"
      fileName="a.webp"
      onDownload={onDownload}
      onMediaDimensionsChange={onSize}
    />,
  );
  const image = screen.getByRole<HTMLImageElement>("img");
  Object.defineProperty(image, "naturalWidth", { value: natural.width });
  Object.defineProperty(image, "naturalHeight", { value: natural.height });
  vi.spyOn(image, "getBoundingClientRect").mockReturnValue({
    left: 100,
    top: 50,
    width: 200,
    height: 100,
  } as DOMRect);
  return { image, onSize, onDownload };
}

describe("ImagePreview", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows the image and tells its size", () => {
    const { image, onSize } = show({ width: 900, height: 450 });
    expect(image.src).toBe("data:image/webp;base64,AAAA");
    fireEvent.load(image);
    expect(onSize).toHaveBeenCalledWith({ width: 900, height: 450 });
  });

  it("zooms to full size where it was clicked, and back", () => {
    const { image } = show({ width: 900, height: 450 });
    const pane = screen.getByRole("button").parentElement!;
    Object.defineProperties(pane, {
      scrollWidth: { value: 900 },
      scrollHeight: { value: 450 },
      clientWidth: { value: 200 },
      clientHeight: { value: 100 },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "fileManager.zoomIn" }),
      {
        detail: 1,
        clientX: 250,
        clientY: 100,
      },
    );
    expect(image.style.width).toBe("900px");
    expect(pane.scrollLeft).toBe(900 * 0.75 - 100);
    expect(pane.scrollTop).toBe(450 * 0.5 - 50);
    fireEvent.click(
      screen.getByRole("button", { name: "fileManager.zoomOut" }),
    );
    expect(image.style.width).toBe("");
  });

  it("doubles a small image, also from the keyboard", () => {
    const { image } = show({ width: 16, height: 8 });
    fireEvent.click(screen.getByRole("button"), { detail: 0 });
    expect(image.style.width).toBe("400px");
  });

  it("offers the download when the image is broken", () => {
    const { image, onDownload } = show({ width: 0, height: 0 });
    fireEvent.error(image);
    expect(screen.queryByText("fileManager.imageLoadError")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /download/ }));
    expect(onDownload).toHaveBeenCalledOnce();
  });
});
