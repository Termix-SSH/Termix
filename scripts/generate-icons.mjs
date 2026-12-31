/**
 * Makes every logo file in public/ from one drawing: icon.svg,
 * icon-square.svg, the PNG sizes, icon.ico, favicon.ico, icon.icns, the tray
 * template and banner.png. The drawing is src/ui/theme/brand-mark.ts and the
 * colors are the dark theme's accent and background from tokens.ts.
 *   node scripts/generate-icons.mjs
 */
import sharp from "sharp";
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const publicDir = join(root, "public");
const iconsDir = join(publicDir, "icons");

const { TOKENS } = await import(join(root, "src/ui/theme/tokens.ts"));
const token = (name) => TOKENS.find((t) => t.name === name).dark;
const BG = token("content");
const ACCENT = token("accent");
// The colors the logo had before 27.1, for banner.png.
const OLD_BG = "#141513";
const OLD_ACCENT = "#f59145";

const { brandMarkSvg } = await import(join(root, "src/ui/theme/brand-mark.ts"));
const logoSvg = ({ bg = BG, accent = ACCENT, radius = 0 } = {}) =>
  brandMarkSvg({ bg, accent, radius });

mkdirSync(iconsDir, { recursive: true });
writeFileSync(join(publicDir, "icon.svg"), logoSvg({ radius: 225 }));
writeFileSync(join(publicDir, "icon-square.svg"), logoSvg());

const svgBuffer = readFileSync(join(publicDir, "icon-square.svg"));
const roundBuffer = readFileSync(join(publicDir, "icon.svg"));
const render = (size, svg = svgBuffer) =>
  sharp(svg, { density: 72 * Math.max(1, size / 1024) })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();

const pngSizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const png = Object.fromEntries(
  await Promise.all(pngSizes.map(async (s) => [s, await render(s)])),
);

// Desktop systems show an icon as drawn, so theirs are rounded. Phones cut
// their own shape, so the big web app icons stay square.
const rounded = Object.fromEntries(
  await Promise.all(
    pngSizes.map(async (s) => [s, await render(s, roundBuffer)]),
  ),
);
for (const size of pngSizes) {
  const file = size < 512 ? rounded[size] : png[size];
  writeFileSync(join(iconsDir, `${size}x${size}.png`), file);
}
writeFileSync(join(publicDir, "icon.png"), rounded[1024]);

// macOS also expects a margin: the shape is 824 of 1024.
const macSizes = [16, 32, 64, 128, 256, 512, 1024];
const mac = Object.fromEntries(
  await Promise.all(
    macSizes.map(async (size) => {
      const inner = Math.round((size * 824) / 1024);
      const before = Math.floor((size - inner) / 2);
      const after = size - inner - before;
      return [
        size,
        await sharp(await render(inner, roundBuffer))
          .extend({
            top: before,
            left: before,
            bottom: after,
            right: after,
            background: { r: 0, g: 0, b: 0, alpha: 0 },
          })
          .png({ compressionLevel: 9 })
          .toBuffer(),
      ];
    }),
  ),
);
writeFileSync(join(publicDir, "full-icon.png"), png[1024]);

const faviconSizes = [16, 32, 48];
writeFileSync(
  join(publicDir, "favicon.ico"),
  buildIco(
    faviconSizes.map((s) => rounded[s]),
    faviconSizes,
  ),
);
const winSizes = [16, 24, 32, 48, 64, 128, 256];
writeFileSync(
  join(publicDir, "icon.ico"),
  buildIco(
    winSizes.map((s) => rounded[s]),
    winSizes,
  ),
);
writeFileSync(
  join(publicDir, "icon.icns"),
  buildIcns([
    ["icp4", mac[16]],
    ["icp5", mac[32]],
    ["icp6", mac[64]],
    ["ic07", mac[128]],
    ["ic08", mac[256]],
    ["ic09", mac[512]],
    ["ic10", mac[1024]],
    ["ic11", mac[32]],
    ["ic12", mac[64]],
    ["ic13", mac[256]],
    ["ic14", mac[512]],
  ]),
);

// Transparent foreground from the same shapes; macOS colors this template.
const traySvg = readFileSync(join(iconsDir, "trayTemplate.svg"));
for (const scale of [1, 2]) {
  await sharp(traySvg, { density: 72 * scale })
    .resize(16 * scale, 16 * scale)
    .png()
    .toFile(join(iconsDir, `trayTemplate${scale === 2 ? "@2x" : ""}.png`));
}

await recolorBanner(join(publicDir, "banner.png"));

console.log("Logo files made from scripts/generate-icons.mjs");

function hex(c) {
  return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
}

/**
 * banner.png has text that can't be drawn the same here, so its pixels are
 * moved from the old colors to the new ones: each pixel is read as a mix of
 * the old background and either the old accent or a gray, and mixed again
 * with the new colors. Does nothing once the banner has the new background.
 */
async function recolorBanner(file) {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const [ob, oa, nb, na] = [OLD_BG, OLD_ACCENT, BG, ACCENT].map(hex);
  if (data[0] === nb[0] && data[1] === nb[1] && data[2] === nb[2]) return;
  const toward = oa.map((v, i) => v - ob[i]);
  const len = toward.reduce((sum, v) => sum + v * v, 0);
  for (let i = 0; i < data.length; i += 4) {
    const d = [0, 1, 2].map((k) => data[i + k] - ob[k]);
    const a = Math.max(
      0,
      Math.min(1, d.reduce((s, v, k) => s + v * toward[k], 0) / len),
    );
    const off = [0, 1, 2].map((k) => d[k] - a * toward[k]);
    const accentPixel =
      a > 0.05 && Math.hypot(...off) < 3 + 0.1 * Math.hypot(...d);
    // How much foreground a gray pixel has, from its brightest channel.
    const g = Math.max(
      0,
      Math.min(1, Math.max(...d) / (255 - Math.min(...ob))),
    );
    for (let k = 0; k < 3; k++) {
      const v = accentPixel
        ? a * na[k] + (1 - a) * nb[k]
        : data[i + k] + (1 - g) * (nb[k] - ob[k]);
      data[i + k] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  await sharp(data, { raw: info })
    .png({ compressionLevel: 9 })
    .toFile(`${file}.tmp`);
  renameSync(`${file}.tmp`, file);
}

function buildIco(pngBuffers, sizes) {
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + pngBuffers.length * dirEntrySize;
  const entries = pngBuffers.map((buf, i) => {
    const entry = { size: sizes[i], buf, offset };
    offset += buf.length;
    return entry;
  });

  const ico = Buffer.alloc(offset);
  ico.writeUInt16LE(0, 0);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(entries.length, 4);
  entries.forEach((e, i) => {
    const base = headerSize + i * dirEntrySize;
    ico.writeUInt8(e.size > 255 ? 0 : e.size, base);
    ico.writeUInt8(e.size > 255 ? 0 : e.size, base + 1);
    ico.writeUInt16LE(1, base + 4);
    ico.writeUInt16LE(32, base + 6);
    ico.writeUInt32LE(e.buf.length, base + 8);
    ico.writeUInt32LE(e.offset, base + 12);
    e.buf.copy(ico, e.offset);
  });
  return ico;
}

function buildIcns(chunks) {
  const parts = chunks.map(([type, data]) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}
