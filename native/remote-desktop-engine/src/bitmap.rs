//! Clipboard pictures: Windows bitmaps (CF_DIB, CF_DIBV5) to PNG and back.
//! Row by row, so a photo or a wide screenshot fits in the session's memory.

const V1_HEADER: usize = 40;
const V5_HEADER: usize = 124;
const BI_RGB: u32 = 0;
const BI_BITFIELDS: u32 = 3;
/// "sRGB", and pictures as the intent, in a V5 header.
const SRGB: u32 = 0x7352_4742;
const INTENT_IMAGES: u32 = 4;

/// The largest bitmap made here. The channel copies it a few times on its way.
const MAX_BITMAP: usize = 80 * 1024 * 1024;
/// The longest side of a picture, either way.
const MAX_SIDE: u32 = 32_768;

/// Rows are padded to four bytes.
fn stride(width: usize, bits: usize) -> usize {
    (width * bits).div_ceil(32) * 4
}

fn u16_at(data: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(data.get(at..at + 2)?.try_into().ok()?))
}

fn u32_at(data: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?))
}

/// One colour of a pixel: where its bits are, and how many.
#[derive(Clone, Copy)]
struct Channel {
    shift: u32,
    max: u32,
}

impl Channel {
    fn new(mask: u32) -> Option<Self> {
        let shift = mask.trailing_zeros();
        let max = mask.checked_shr(shift).unwrap_or(0);
        // The bits have to be in one piece.
        (max & max.wrapping_add(1) == 0).then_some(Self { shift, max })
    }

    fn get(self, pixel: u32) -> u8 {
        if self.max == 0 {
            return 0;
        }
        let value = u64::from((pixel >> self.shift) & self.max);
        (value * 255 / u64::from(self.max)) as u8
    }
}

struct Bitmap<'a> {
    width: u32,
    height: u32,
    bottom_up: bool,
    bytes: usize,
    red: Channel,
    green: Channel,
    blue: Channel,
    alpha: Option<Channel>,
    rows: std::slice::ChunksExact<'a, u8>,
}

fn parse(data: &[u8]) -> Option<Bitmap<'_>> {
    let header = u32_at(data, 0)? as usize;
    if !(V1_HEADER..=V5_HEADER).contains(&header) {
        return None;
    }
    let width = u32_at(data, 4)?;
    let signed_height = u32_at(data, 8)? as i32;
    let height = signed_height.unsigned_abs();
    if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE {
        return None;
    }
    let bits = u16_at(data, 14)?;
    let compression = u32_at(data, 16)?;
    let mut colors = u32_at(data, 32)? as usize * 4;
    let masks = match (compression, bits) {
        (BI_RGB, 16) => [0x7c00, 0x03e0, 0x001f],
        (BI_RGB, 24 | 32) => [0x00ff_0000, 0x0000_ff00, 0x0000_00ff],
        (BI_BITFIELDS, 16 | 32) => {
            // The short header has them after it, the long ones inside.
            if header == V1_HEADER {
                colors = colors.checked_add(12)?;
            }
            [u32_at(data, 40)?, u32_at(data, 44)?, u32_at(data, 48)?]
        }
        _ => return None,
    };
    let alpha = if header >= 56 && bits == 32 { u32_at(data, 52)? } else { 0 };
    let line = stride(width as usize, usize::from(bits));
    let size = line.checked_mul(height as usize)?;
    let start = header.checked_add(colors)?;
    let pixels = data.get(start..start.checked_add(size)?)?;
    Some(Bitmap {
        width,
        height,
        bottom_up: signed_height > 0,
        bytes: usize::from(bits / 8),
        red: Channel::new(masks[0])?,
        green: Channel::new(masks[1])?,
        blue: Channel::new(masks[2])?,
        alpha: if alpha == 0 { None } else { Some(Channel::new(alpha)?) },
        rows: pixels.chunks_exact(line),
    })
}

fn pixel(bytes: &[u8]) -> u32 {
    let mut value = [0; 4];
    value[..bytes.len()].copy_from_slice(bytes);
    u32::from_le_bytes(value)
}

/// A bitmap from the session as PNG. Nothing when it is of another kind.
pub fn to_png(data: &[u8]) -> Option<Vec<u8>> {
    let Bitmap { width, height, bottom_up, bytes, red, green, blue, alpha, rows } = parse(data)?;
    let pixels = |row| <[u8]>::chunks_exact(row, bytes).take(width as usize).map(pixel);
    // Many apps name an alpha channel and leave it empty.
    let alpha = alpha.filter(|a| rows.clone().any(|row| pixels(row).any(|p| a.get(p) != 0)));

    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(if alpha.is_some() { png::ColorType::Rgba } else { png::ColorType::Rgb });
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_deflate_compression(png::DeflateCompression::Level(1));
    encoder.set_filter(png::Filter::Adaptive);
    let mut writer = encoder.write_header().ok()?;
    let mut stream = writer.stream_writer().ok()?;
    let mut line = Vec::with_capacity(width as usize * 4);
    let mut write = |row| {
        line.clear();
        for p in pixels(row) {
            line.extend_from_slice(&[red.get(p), green.get(p), blue.get(p)]);
            if let Some(a) = alpha {
                line.push(a.get(p));
            }
        }
        std::io::Write::write_all(&mut stream, &line)
    };
    if bottom_up {
        rows.rev().try_for_each(&mut write).ok()?;
    } else {
        rows.into_iter().try_for_each(&mut write).ok()?;
    }
    stream.finish().ok()?;
    writer.finish().ok()?;
    Some(out)
}

/// A PNG as a bitmap for the session. Transparency is kept while it fits,
/// a larger picture goes on white.
pub fn from_png(png: &[u8], v5: bool) -> Option<Vec<u8>> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(png));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().ok()?;
    let (width, height) = (reader.info().width, reader.info().height);
    if width > MAX_SIDE || height > MAX_SIDE {
        return None;
    }
    let samples = reader.output_color_type().0.samples();
    let transparent = samples == 2 || samples == 4;
    let size = |bits| stride(width as usize, bits).checked_mul(height as usize);
    let bits = if transparent && size(32)? <= MAX_BITMAP { 32 } else { 24 };
    let pixels = size(bits)?;
    if pixels > MAX_BITMAP {
        return None;
    }

    let header = if v5 { V5_HEADER } else { V1_HEADER };
    let mut out = vec![0; header + pixels];
    let mut set = |at: usize, value: u32| out[at..at + 4].copy_from_slice(&value.to_le_bytes());
    set(0, header as u32);
    set(4, width);
    set(8, height);
    set(12, 1 | (bits as u32) << 16);
    set(20, pixels as u32);
    if v5 {
        for (at, mask) in [(40, 0x00ff_0000), (44, 0x0000_ff00), (48, 0x0000_00ff)] {
            set(at, mask);
        }
        set(52, if bits == 32 { 0xff00_0000 } else { 0 });
        set(56, SRGB);
        set(108, INTENT_IMAGES);
    }

    // The first row of a bitmap is the bottom one.
    let mut lines = out[header..].chunks_exact_mut(stride(width as usize, bits)).rev();
    let mut put = |row: &[u8]| {
        let line = lines.next()?;
        for (to, from) in line.chunks_exact_mut(bits / 8).zip(row.chunks_exact(samples)) {
            let (r, g, b, a) = match *from {
                [y] => (y, y, y, 255),
                [y, a] => (y, y, y, a),
                [r, g, b] => (r, g, b, 255),
                [r, g, b, a] => (r, g, b, a),
                _ => return None,
            };
            if bits == 32 {
                to.copy_from_slice(&[b, g, r, a]);
            } else {
                let on_white = |c: u8| ((u32::from(c) * u32::from(a) + 255 * (255 - u32::from(a))) / 255) as u8;
                to.copy_from_slice(&[on_white(b), on_white(g), on_white(r)]);
            }
        }
        Some(())
    };
    if reader.info().interlaced {
        let mut all = vec![0; reader.output_buffer_size().filter(|size| *size <= MAX_BITMAP)?];
        let line = reader.next_frame(&mut all).ok()?.line_size;
        all.chunks_exact(line).try_for_each(&mut put)?;
    } else {
        for _ in 0..height {
            put(reader.next_row().ok()??.data())?;
        }
    }
    Some(out)
}

#[cfg(test)]
#[path = "bitmap_tests.rs"]
mod tests;
