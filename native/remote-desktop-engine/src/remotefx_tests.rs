use super::*;
use ironrdp_egfx::pdu::PixelFormat;
use ironrdp_graphics::rfx_encode_component;
use ironrdp_pdu::codecs::rfx::*;

fn rect(left: u16, top: u16, right: u16, bottom: u16) -> ExclusiveRectangle {
    ExclusiveRectangle { left, top, right, bottom }
}

/// One grey 64x64 tile that updates `parts`, headers only in the first frame.
fn picture(headers: bool, grey: i16, parts: &[[u16; 4]]) -> Vec<u8> {
    let quant = Quant { ll3: 6, lh3: 6, hl3: 6, hh3: 6, lh2: 6, hl2: 6, hh2: 6, lh1: 6, hl1: 6, hh1: 6 };
    let entropy_algorithm = EntropyAlgorithm::Rlgr3;
    let component = |level: i16| {
        let mut out = vec![0; 8192];
        let size = rfx_encode_component(&mut [level; 4096], &mut out, &quant, entropy_algorithm).unwrap();
        out.truncate(size);
        out
    };
    let (y, zero) = (component((grey - 128) << 5), component(0));
    let mut blocks = Vec::new();
    if headers {
        blocks.push(Block::Sync(SyncPdu));
        blocks.push(Block::CodecVersions(CodecVersionsPdu));
        blocks.push(Block::Channels(ChannelsPdu(vec![RfxChannel { width: 64, height: 64 }])));
        blocks.push(Block::CodecChannel(CodecChannel::Context(ContextPdu {
            flags: OperatingMode::IMAGE_MODE,
            entropy_algorithm,
        })));
    }
    let rectangles = parts.iter().map(|&[x, y, width, height]| RfxRectangle { x, y, width, height }).collect();
    for channel in [
        CodecChannel::FrameBegin(FrameBeginPdu { index: 0, number_of_regions: 1 }),
        CodecChannel::Region(RegionPdu { rectangles }),
        CodecChannel::TileSet(TileSetPdu {
            entropy_algorithm,
            quants: vec![quant],
            tiles: vec![Tile {
                y_quant_index: 0,
                cb_quant_index: 0,
                cr_quant_index: 0,
                x: 0,
                y: 0,
                y_data: &y,
                cb_data: &zero,
                cr_data: &zero,
            }],
        }),
        CodecChannel::FrameEnd(FrameEndPdu),
    ] {
        blocks.push(Block::CodecChannel(channel));
    }
    let wire: Vec<u8> = blocks.iter().flat_map(|b| encode_vec(b).unwrap()).collect();
    encode_vec(&WireToSurface1Pdu {
        surface_id: 5,
        codec_id: Codec1Type::RemoteFx,
        pixel_format: PixelFormat::XRgb,
        destination_rectangle: rect(10, 20, 74, 84),
        bitmap_data: wire,
    })
    .unwrap()
}

fn read(mut wire: &[u8]) -> Vec<(ExclusiveRectangle, Vec<u8>)> {
    let mut out = Vec::new();
    while !wire.is_empty() {
        let length = u32::from_le_bytes([wire[4], wire[5], wire[6], wire[7]]) as usize;
        let GfxPdu::WireToSurface1(pdu) = ironrdp_core::decode(&wire[..length]).unwrap() else {
            panic!("not a picture");
        };
        assert_eq!((pdu.surface_id, pdu.codec_id), (5, Codec1Type::Uncompressed));
        out.push((pdu.destination_rectangle, pdu.bitmap_data));
        wire = &wire[length..];
    }
    out
}

#[test]
fn draws_only_the_parts_a_picture_names() {
    let mut fx = RemoteFx::default();
    let first = read(&fx.uncompressed(&picture(true, 200, &[[0, 0, 64, 64]]), (100, 100)));
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].0, rect(10, 20, 74, 84));
    assert!(first[0].1.chunks_exact(4).all(|p| p[..3].iter().all(|c| c.abs_diff(200) < 6)));

    let parts = [[1, 2, 3, 4], [60, 60, 9, 9]];
    let next = read(&fx.uncompressed(&picture(false, 90, &parts), (100, 100)));
    let places: Vec<_> = next.iter().map(|(at, _)| at.clone()).collect();
    assert_eq!(places, [rect(11, 22, 14, 26), rect(70, 80, 74, 84)]);
    assert_eq!(next[0].1.len(), 3 * 4 * 4);
    assert!(next[0].1.chunks_exact(4).all(|p| p[0].abs_diff(90) < 6));
}

#[test]
fn takes_the_whole_picture_when_no_part_is_named() {
    for parts in [vec![], vec![[0, 0, 64, 64]; 40]] {
        let out = read(&RemoteFx::default().uncompressed(&picture(true, 50, &parts), (100, 100)));
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].0, rect(10, 20, 74, 84));
    }
}

#[test]
fn skips_what_it_cannot_use() {
    let good = picture(true, 50, &[]);
    let mut fx = RemoteFx::default();
    assert!(fx.uncompressed(&good, (0, 0)).is_empty());
    assert!(fx.uncompressed(&good, (73, 100)).is_empty());
    assert!(fx.uncompressed(&good[..good.len() - 4], (100, 100)).is_empty());
    assert!(fx.uncompressed(&good[..9], (100, 100)).is_empty());
    assert!(regions(&[]).is_none());
    assert!(regions(&[0xc6, 0xcc, 2, 0, 0, 0]).is_none());
}
