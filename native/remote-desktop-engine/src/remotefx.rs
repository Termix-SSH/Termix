//! RemoteFX pictures on the graphics channel. IronRDP only knows them outside
//! of it, but FreeRDP's server sends them when there is no H.264.

use ironrdp::graphics::image_processing::PixelFormat as Pixels;
use ironrdp::pdu::codecs::rfx::{Block, CodecChannel};
use ironrdp::pdu::geometry::{ExclusiveRectangle, InclusiveRectangle};
use ironrdp::session::image::DecodedImage;
use ironrdp::session::rfx::DecodingContext;
use ironrdp_core::{decode_cursor, encode_vec, Decode as _, ReadCursor};
use ironrdp_egfx::pdu::{Codec1Type, GfxPdu, WireToSurface1Pdu};

const REGION: u16 = 0xccc6;
const HEADER: usize = 6;

#[derive(Default)]
pub struct RemoteFx(DecodingContext);

impl RemoteFx {
    /// The same picture as uncompressed commands. A surface keeps what the
    /// picture leaves out, so only the parts it names are in them.
    pub fn uncompressed(&mut self, body: &[u8], surface: (u16, u16)) -> Vec<u8> {
        let Ok(pdu) = WireToSurface1Pdu::decode(&mut ReadCursor::new(body)) else {
            return Vec::new();
        };
        let target = &pdu.destination_rectangle;
        if target.right > surface.0 || target.bottom > surface.1 {
            return Vec::new();
        }
        let (width, height) = (target.right.saturating_sub(target.left), target.bottom.saturating_sub(target.top));
        if width == 0 || height == 0 || !quants_exist(&pdu.bitmap_data) {
            return Vec::new();
        }
        let mut image = DecodedImage::new(Pixels::BgrA32, width, height);
        let whole = InclusiveRectangle { left: 0, top: 0, right: width - 1, bottom: height - 1 };
        if self.0.decode(&mut image, &whole, &mut ReadCursor::new(&pdu.bitmap_data)).is_err() {
            return Vec::new();
        }
        let pixels = |list: &[[u16; 4]]| list.iter().map(|r| usize::from(r[2]) * usize::from(r[3])).sum::<usize>();
        let all = [[0, 0, width, height]];
        // More than the picture has means parts on top of each other.
        let parts = regions(&pdu.bitmap_data).filter(|list| pixels(list) <= pixels(&all));
        let mut out = Vec::new();
        for [x, y, w, h] in parts.unwrap_or_else(|| all.to_vec()) {
            let (w, h) = (w.min(width.saturating_sub(x)), h.min(height.saturating_sub(y)));
            if w == 0 || h == 0 {
                continue;
            }
            let mut pixels = Vec::with_capacity(usize::from(w) * usize::from(h) * 4);
            for row in y..y + h {
                let from = usize::from(row) * image.stride() + usize::from(x) * 4;
                pixels.extend_from_slice(&image.data()[from..from + usize::from(w) * 4]);
            }
            let part = GfxPdu::WireToSurface1(WireToSurface1Pdu {
                surface_id: pdu.surface_id,
                codec_id: Codec1Type::Uncompressed,
                pixel_format: pdu.pixel_format,
                destination_rectangle: ExclusiveRectangle {
                    left: target.left + x,
                    top: target.top + y,
                    right: target.left + x + w,
                    bottom: target.top + y + h,
                },
                bitmap_data: pixels,
            });
            out.extend(encode_vec(&part).unwrap_or_default());
        }
        out
    }
}

/// IronRDP looks up the quantization a tile names without checking there is one.
fn quants_exist(data: &[u8]) -> bool {
    let mut blocks = ReadCursor::new(data);
    while !blocks.is_empty() {
        // IronRDP says what is wrong with a block it cannot read.
        let Ok(block) = decode_cursor::<Block<'_>>(&mut blocks) else {
            break;
        };
        if let Block::CodecChannel(CodecChannel::TileSet(set)) = block {
            let missing = |index: u8| usize::from(index) >= set.quants.len();
            if set.tiles.iter().any(|t| [t.y_quant_index, t.cb_quant_index, t.cr_quant_index].into_iter().any(missing)) {
                return false;
            }
        }
    }
    true
}

/// X, y, width and height of the parts a picture updates, None for all of it.
fn regions(mut data: &[u8]) -> Option<Vec<[u16; 4]>> {
    let word = |b: &[u8], at: usize| Some(u16::from_le_bytes([*b.get(at)?, *b.get(at + 1)?]));
    loop {
        let length = usize::from(word(data, 2)?) | usize::from(word(data, 4)?) << 16;
        let block = data.get(..length).filter(|_| length > HEADER)?;
        if word(block, 0)? == REGION {
            // Codec, channel and flags are one byte each.
            let count = usize::from(word(block, HEADER + 3)?);
            let list = block.get(HEADER + 5..HEADER + 5 + count * 8)?;
            let list = list.chunks_exact(8).map(|r| [0, 2, 4, 6].map(|at| u16::from_le_bytes([r[at], r[at + 1]])));
            return Some(list.collect()).filter(|_: &Vec<_>| count > 0);
        }
        data = &data[length..];
    }
}

#[cfg(test)]
#[path = "remotefx_tests.rs"]
mod tests;
