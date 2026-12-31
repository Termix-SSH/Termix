/** Writes the engine's graphics commands, see native/.../graphics.rs. */
export const u16 = (n: number) => [n & 255, n >> 8];
export const u32 = (n: number) => [...u16(n & 0xffff), ...u16(n >>> 16)];

export const wire = {
  reset: (w: number, h: number) => [1, ...u32(w), ...u32(h)],
  create: (id: number, w: number, h: number) => [2, ...[id, w, h].flatMap(u16)],
  map: (id: number, x: number, y: number, w = 0, h = 0) => [
    4,
    ...u16(id),
    ...[x, y, w, h].flatMap(u32),
  ],
  image: (id: number, x: number, y: number, data: number[]) => [
    10,
    ...[id, x, y].flatMap(u16),
    ...u32(data.length),
    ...data,
  ],
  video: (id: number, view: number, rects: number[][], data: number[]) => [
    11,
    ...u16(id),
    view,
    ...u32(rects.length),
    ...rects.flat().flatMap(u16),
    ...u32(data.length),
    ...data,
  ],
  end: (frame: number) => [12, ...u32(frame)],
};

export const batch = (data: number[]) => [...u32(data.length), ...data];
