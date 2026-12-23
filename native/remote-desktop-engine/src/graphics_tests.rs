use super::*;
use ironrdp_core::{decode, encode_vec};
use ironrdp_egfx::pdu::{
    CapabilitiesConfirmPdu, Color, CreateSurfacePdu, DeleteSurfacePdu, EndFramePdu, MapSurfaceToOutputPdu,
    MapSurfaceToScaledOutputPdu, PixelFormat, QuantQuality, ResetGraphicsPdu, StartFramePdu, Timestamp,
};

fn rect(left: u16, top: u16, right: u16, bottom: u16) -> ExclusiveRectangle {
    ExclusiveRectangle { left, top, right, bottom }
}

fn feed(gfx: &mut BrowserGraphics, pdus: &[GfxPdu]) -> Vec<GfxPdu> {
    let mut wire = vec![0xe0, 0x04];
    for pdu in pdus {
        wire.extend_from_slice(&encode_vec(pdu).unwrap());
    }
    sent(gfx.process(1, &wire).unwrap())
}

fn sent(messages: Vec<DvcMessage>) -> Vec<GfxPdu> {
    messages
        .iter()
        .map(|m| decode(&encode_vec(m.as_ref()).unwrap()).unwrap())
        .collect()
}

fn confirm(h264: bool) -> GfxPdu {
    let off = if h264 { 0 } else { AVC_DISABLED };
    GfxPdu::CapabilitiesConfirm(CapabilitiesConfirmPdu::from_typed(&CapabilitySet::V10_7 {
        flags: CapabilitiesV107Flags::from_bits_retain(off),
    }))
}

fn started(h264: bool) -> BrowserGraphics {
    let mut gfx = BrowserGraphics::new(Some(h264));
    assert_eq!(gfx.start(1).unwrap().len(), 1);
    feed(&mut gfx, &[confirm(h264)]);
    gfx.events.clear();
    gfx
}

fn setup() -> Vec<GfxPdu> {
    vec![
        GfxPdu::ResetGraphics(ResetGraphicsPdu { width: 64, height: 32, monitors: vec![] }),
        GfxPdu::CreateSurface(CreateSurfacePdu {
            surface_id: 1,
            width: 64,
            height: 32,
            pixel_format: PixelFormat::XRgb,
        }),
        GfxPdu::MapSurfaceToOutput(MapSurfaceToOutputPdu {
            surface_id: 1,
            output_origin_x: 0,
            output_origin_y: 0,
        }),
    ]
}

fn start_frame(frame_id: u32) -> GfxPdu {
    let timestamp = Timestamp { milliseconds: 0, seconds: 0, minutes: 0, hours: 0 };
    GfxPdu::StartFrame(StartFramePdu { timestamp, frame_id })
}

fn end_frame(frame_id: u32) -> GfxPdu {
    GfxPdu::EndFrame(EndFramePdu { frame_id })
}

/// `color` is blue, green, red as on the wire.
fn pixels(at: ExclusiveRectangle, color: [u8; 3]) -> GfxPdu {
    let count = area(&at);
    GfxPdu::WireToSurface1(WireToSurface1Pdu {
        surface_id: 1,
        codec_id: Codec1Type::Uncompressed,
        pixel_format: PixelFormat::XRgb,
        destination_rectangle: at,
        bitmap_data: [color[0], color[1], color[2], 0].repeat(count),
    })
}

fn fill(at: ExclusiveRectangle) -> GfxPdu {
    GfxPdu::SolidFill(SolidFillPdu {
        surface_id: 1,
        fill_pixel: Color { b: 3, g: 2, r: 1, xa: 0 },
        rectangles: vec![at],
    })
}

fn video_stream(data: &[u8]) -> Avc420BitmapStream<'_> {
    Avc420BitmapStream {
        rectangles: vec![rect(0, 0, 64, 32)],
        quant_qual_vals: vec![QuantQuality {
            quantization_parameter: 20,
            progressive: false,
            quality: 100,
        }],
        data,
    }
}

fn video(codec_id: Codec1Type, bitmap_data: Vec<u8>) -> GfxPdu {
    GfxPdu::WireToSurface1(WireToSurface1Pdu {
        surface_id: 1,
        codec_id,
        pixel_format: PixelFormat::XRgb,
        destination_rectangle: rect(0, 0, 64, 32),
        bitmap_data,
    })
}

struct Batch {
    data: Vec<u8>,
    at: usize,
}

impl Batch {
    fn u8(&mut self) -> u8 {
        self.at += 1;
        self.data[self.at - 1]
    }
    fn u16(&mut self) -> u16 {
        u16::from(self.u8()) | u16::from(self.u8()) << 8
    }
    fn u32(&mut self) -> u32 {
        u32::from(self.u16()) | u32::from(self.u16()) << 16
    }
    fn bytes(&mut self) -> Vec<u8> {
        let n = self.u32() as usize;
        self.at += n;
        self.data[self.at - n..self.at].to_vec()
    }
    fn skip(&mut self, n: usize) {
        self.at += n;
    }
    fn done(&self) -> bool {
        self.at == self.data.len()
    }
}

fn batches(gfx: &mut BrowserGraphics) -> Vec<(Batch, Option<u32>)> {
    std::mem::take(&mut gfx.events)
        .into_iter()
        .filter_map(|e| match e {
            GraphicsEvent::Commands { data, end } => Some((Batch { data, at: 0 }, end)),
            _ => None,
        })
        .collect()
}

/// The commands of one batch, by number.
fn codes(b: &mut Batch) -> Vec<u8> {
    let mut out = Vec::new();
    while !b.done() {
        let code = b.u8();
        out.push(code);
        match code {
            op::RESET => b.skip(8),
            op::CREATE => b.skip(6),
            op::DELETE | op::EVICT => b.skip(2),
            op::MAP => b.skip(18),
            op::FILL => {
                b.skip(5);
                let n = b.u32() as usize;
                b.skip(n * 8);
            }
            op::COPY => {
                b.skip(12);
                let n = b.u32() as usize;
                b.skip(n * 4);
            }
            op::STORE => b.skip(12),
            op::PAINT => {
                b.skip(4);
                let n = b.u32() as usize;
                b.skip(n * 4);
            }
            op::IMAGE => {
                b.skip(6);
                b.bytes();
            }
            op::VIDEO => {
                b.skip(3);
                let n = b.u32() as usize;
                b.skip(n * 8);
                b.bytes();
            }
            op::END => b.skip(4),
            _ => panic!("unknown command {code}"),
        }
    }
    out
}

fn read_png(data: &[u8]) -> (u32, u32, Vec<u8>, usize) {
    let mut reader = png::Decoder::new(std::io::Cursor::new(data)).read_info().unwrap();
    let mut out = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut out).unwrap();
    let channels = info.color_type.samples();
    (info.width, info.height, out, channels)
}

#[test]
fn offers_h264_only_when_asked() {
    for h264 in [true, false] {
        let mut gfx = BrowserGraphics::new(Some(h264));
        let messages = sent(gfx.start(1).unwrap());
        assert_eq!(
            messages,
            [GfxPdu::CapabilitiesAdvertise(CapabilitiesAdvertisePdu::from_typed(&capabilities(h264)))]
        );
        for set in capabilities(h264) {
            let bytes = encode_vec(&CapabilitiesConfirmPdu::from_typed(&set)).unwrap();
            let (version, on) = confirmed(&bytes);
            assert_eq!(on, h264 && version > 0x0008_0004, "{set:?}");
        }
    }
}

#[test]
fn commands_reach_the_browser_in_order() {
    let mut gfx = started(true);
    assert!(feed(&mut gfx, &setup()).is_empty());
    let answers = feed(
        &mut gfx,
        &[
            start_frame(7),
            video(Codec1Type::Avc420, encode_vec(&video_stream(b"nal")).unwrap()),
            GfxPdu::SurfaceToCache(SurfaceToCachePdu {
                surface_id: 1,
                cache_key: 9,
                cache_slot: 4,
                source_rectangle: rect(0, 0, 8, 8),
            }),
            pixels(rect(0, 0, 2, 2), [30, 20, 10]),
            GfxPdu::CacheToSurface(CacheToSurfacePdu {
                cache_slot: 4,
                surface_id: 1,
                destination_points: vec![Point { x: 16, y: 16 }],
            }),
            GfxPdu::SurfaceToSurface(SurfaceToSurfacePdu {
                source_surface_id: 1,
                destination_surface_id: 1,
                source_rectangle: rect(0, 0, 8, 8),
                destination_points: vec![Point { x: 24, y: 0 }],
            }),
            fill(rect(0, 0, 4, 4)),
            GfxPdu::EvictCacheEntry(EvictCacheEntryPdu { cache_slot: 4 }),
            end_frame(7),
            GfxPdu::DeleteSurface(DeleteSurfacePdu { surface_id: 1 }),
        ],
    );
    // The browser acknowledges, not this side.
    assert!(answers.is_empty(), "{answers:?}");
    let mut all = batches(&mut gfx);
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].1, Some(7));
    assert_eq!(
        codes(&mut all[0].0),
        [
            op::RESET, op::CREATE, op::MAP, op::VIDEO, op::STORE, op::IMAGE, op::PAINT, op::COPY, op::FILL, op::EVICT,
            op::END
        ]
    );
    feed(&mut gfx, &[start_frame(8), end_frame(8)]);
    assert_eq!(codes(&mut batches(&mut gfx)[0].0), [op::DELETE, op::END]);
}

#[test]
fn acknowledges_when_the_browser_drew() {
    let mut gfx = started(true);
    for (count, id) in [(1, 7), (2, 9)] {
        let (channel, messages) = gfx.frame_done(id).unwrap();
        assert_eq!(channel, 1);
        assert_eq!(
            sent(messages),
            [GfxPdu::FrameAcknowledge(FrameAcknowledgePdu {
                queue_depth: QueueDepth::Unavailable,
                frame_id: id,
                total_frames_decoded: count,
            })]
        );
    }
    assert!(started(false).frame_done(7).is_none());
}

#[test]
fn full_colour_video_becomes_a_main_and_a_chroma_picture() {
    for (codec, chroma) in [(Codec1Type::Avc444, VIDEO_CHROMA_V1), (Codec1Type::Avc444v2, VIDEO_CHROMA_V2)] {
        for (encoding, expected) in [
            (Encoding::LUMA_AND_CHROMA, vec![(VIDEO_MAIN, b"one".to_vec()), (chroma, b"two".to_vec())]),
            (Encoding::LUMA, vec![(VIDEO_MAIN, b"one".to_vec())]),
            (Encoding::CHROMA, vec![(chroma, b"one".to_vec())]),
        ] {
            let mut gfx = started(true);
            let stream = Avc444BitmapStream {
                encoding,
                stream1: video_stream(b"one"),
                stream2: (encoding == Encoding::LUMA_AND_CHROMA).then(|| video_stream(b"two")),
            };
            feed(&mut gfx, &[start_frame(1), video(codec, encode_vec(&stream).unwrap()), end_frame(1)]);
            let mut b = batches(&mut gfx).remove(0).0;
            for (kind, data) in expected {
                assert_eq!((b.u8(), b.u16(), b.u8(), b.u32()), (op::VIDEO, 1, kind, 1));
                assert_eq!((b.u16(), b.u16(), b.u16(), b.u16()), (0, 0, 64, 32));
                assert_eq!(b.bytes(), data);
            }
            assert_eq!(b.u8(), op::END);
        }
    }
}

#[test]
fn neighbouring_tiles_share_one_image() {
    let mut gfx = started(true);
    feed(&mut gfx, &setup());
    feed(
        &mut gfx,
        &[
            start_frame(1),
            pixels(rect(0, 0, 4, 2), [30, 20, 10]),
            pixels(rect(4, 0, 8, 2), [60, 50, 40]),
            // On top of the first one, so it has to win.
            pixels(rect(0, 0, 1, 1), [9, 8, 7]),
            pixels(rect(40, 20, 42, 22), [1, 1, 1]),
            end_frame(1),
        ],
    );
    let mut b = batches(&mut gfx).remove(0).0;
    let list = codes(&mut b);
    assert_eq!(list.iter().filter(|c| **c == op::IMAGE).count(), 2);
    b.at = 9 + 7 + 19;
    let mut images = Vec::new();
    while b.u8() == op::IMAGE {
        images.push((b.u16(), b.u16(), b.u16(), read_png(&b.bytes())));
    }
    images.sort_by_key(|i| i.1);
    let (surface, x, y, (w, h, data, channels)) = &images[0];
    assert_eq!((*surface, *x, *y, *w, *h), (1, 0, 0, 8, 2));
    assert_eq!(&data[..3], [7, 8, 9]);
    assert_eq!(&data[*channels..channels + 3], [10, 20, 30]);
    assert_eq!(&data[channels * 4..channels * 4 + 3], [40, 50, 60]);
    assert_eq!((images[1].1, images[1].2), (40, 20));
}

#[test]
fn gaps_between_tiles_stay_clear() {
    let mut list = Commands { on: true, ..Commands::default() };
    list.image(1, &rect(0, 0, 4, 4), &[5; 64]);
    list.image(1, &rect(4, 1, 8, 5), &[6; 64]);
    let data = list.take();
    let mut b = Batch { data, at: 7 };
    let (w, h, pixels, channels) = read_png(&b.bytes());
    assert!(b.done());
    assert_eq!((w, h, channels), (8, 5, 4));
    assert_eq!(pixels[7 * 4 + 3], 0);
    assert_eq!(pixels[3], 255);
    assert_eq!(pixels[(8 + 7) * 4 + 3], 255);
}

#[test]
fn a_scaled_surface_keeps_its_size_on_screen() {
    let mut gfx = started(true);
    feed(
        &mut gfx,
        &[
            GfxPdu::MapSurfaceToScaledOutput(MapSurfaceToScaledOutputPdu {
                surface_id: 1,
                output_origin_x: 5,
                output_origin_y: 6,
                target_width: 70,
                target_height: 80,
            }),
            start_frame(1),
            end_frame(1),
        ],
    );
    let mut b = batches(&mut gfx).remove(0).0;
    assert_eq!((b.u8(), b.u16()), (op::MAP, 1));
    assert_eq!((b.u32(), b.u32(), b.u32(), b.u32()), (5, 6, 70, 80));
}

#[test]
fn plain_mode_draws_here_and_acknowledges() {
    let mut gfx = started(false);
    feed(&mut gfx, &setup());
    let answers = feed(&mut gfx, &[start_frame(3), pixels(rect(2, 1, 4, 3), [30, 20, 10]), end_frame(3)]);
    assert!(matches!(answers[..], [GfxPdu::FrameAcknowledge(FrameAcknowledgePdu { frame_id: 3, .. })]));
    assert!(gfx.events.iter().any(|e| matches!(e, GraphicsEvent::Resize { width: 64, height: 32 })));
    assert!(gfx.events.iter().any(|e| matches!(e, GraphicsEvent::Dirty(_))));
    assert!(batches(&mut gfx).is_empty());
    let at = (64 + 2) * 4;
    assert_eq!(gfx.canvas.data[at..at + 3], [10, 20, 30]);
    assert_eq!(gfx.canvas.data[..3], [0, 0, 0]);
}

#[test]
fn switches_to_a_plain_picture_and_back() {
    let mut gfx = started(true);
    feed(&mut gfx, &setup());
    let Switch::Send(1, messages) = gfx.switch(false) else {
        panic!("nothing sent");
    };
    assert_eq!(
        sent(messages),
        [GfxPdu::CapabilitiesAdvertise(CapabilitiesAdvertisePdu::from_typed(&capabilities(false)))]
    );
    // Frames already on their way still belong to the browser.
    feed(&mut gfx, &[start_frame(1), fill(rect(0, 0, 4, 4)), end_frame(1)]);
    assert_eq!(batches(&mut gfx).len(), 1);
    feed(&mut gfx, &[confirm(false)]);
    assert!(matches!(gfx.events[..], [GraphicsEvent::Mode { h264: false, .. }, GraphicsEvent::Resize { .. }]));
    let mut pdus = setup();
    pdus.extend([start_frame(1), fill(rect(0, 0, 4, 4)), end_frame(1)]);
    feed(&mut gfx, &pdus);
    assert_eq!(gfx.canvas.data[..3], [1, 2, 3]);

    // Asked twice while waiting: only the last answer counts.
    assert!(matches!(gfx.switch(true), Switch::Send(..)));
    assert!(matches!(gfx.switch(false), Switch::Later));
    assert!(matches!(feed(&mut gfx, &[confirm(true)])[..], [GfxPdu::CapabilitiesAdvertise(_)]));
    assert!(feed(&mut gfx, &[confirm(false)]).is_empty());
    assert!(!gfx.h264);
}

#[test]
fn draws_here_when_the_server_does_not_repeat_the_screen_size() {
    let mut gfx = started(true);
    feed(&mut gfx, &setup());
    gfx.switch(false);
    let mut pdus = vec![confirm(false)];
    pdus.extend(setup().split_off(1));
    pdus.extend([start_frame(1), fill(rect(0, 0, 4, 4)), end_frame(1)]);
    feed(&mut gfx, &pdus);
    assert_eq!((gfx.canvas.width, gfx.canvas.height), (64, 32));
    assert_eq!(gfx.canvas.data[..3], [1, 2, 3]);
    assert!(gfx.events.iter().any(|e| matches!(e, GraphicsEvent::Dirty(_))));
}

#[test]
fn notices_a_server_that_goes_on_with_h264() {
    let stuck = |gfx: &BrowserGraphics| gfx.events.iter().filter(|e| matches!(e, GraphicsEvent::Stuck)).count();
    let picture = || video(Codec1Type::Avc420, encode_vec(&video_stream(&[1, 2, 3])).unwrap());
    let mut gfx = started(true);
    feed(&mut gfx, &setup());
    gfx.switch(false);
    // Sent before it heard about the switch.
    feed(&mut gfx, &[start_frame(1), picture(), end_frame(1)]);
    assert_eq!(stuck(&gfx), 0);
    feed(&mut gfx, &[confirm(false)]);
    feed(&mut gfx, &setup());
    feed(&mut gfx, &[start_frame(2), picture(), picture(), end_frame(2)]);
    assert_eq!(stuck(&gfx), 1);

    // A new connection would not help when it was plain from the start.
    let mut gfx = started(false);
    feed(&mut gfx, &setup());
    feed(&mut gfx, &[start_frame(1), picture(), end_frame(1)]);
    assert_eq!(stuck(&gfx), 0);
}

#[test]
fn starts_over_with_a_server_that_kept_its_old_surfaces() {
    let mut gfx = started(true);
    feed(&mut gfx, &setup());
    gfx.switch(false);
    feed(&mut gfx, &[confirm(false)]);
    feed(&mut gfx, &[start_frame(1), video(Codec1Type::RemoteFx, vec![0; 8]), end_frame(1)]);
    assert!(gfx.events.iter().any(|e| matches!(e, GraphicsEvent::Stuck)));
}

#[test]
fn only_big_photos_lose_quality() {
    let noise: Vec<u8> = (0..160u32 * 160 * 4).map(|i| (i.wrapping_mul(2_654_435_761) >> 24) as u8).collect();
    let text: Vec<u8> = (0..160 * 160).flat_map(|i| if i % 9 == 0 { [0, 0, 0, 0] } else { [255; 4] }).collect();
    let image = |pixels: &[u8], size: u16| {
        let mut list = Commands { on: true, ..Commands::default() };
        list.image(1, &rect(0, 0, size, size), pixels);
        Batch { data: list.take(), at: 7 }.bytes()
    };
    assert_eq!(image(&noise, 160)[..2], [0xff, 0xd8]);
    assert_eq!(image(&text, 160)[1..4], *b"PNG");
    assert_eq!(image(&noise, 100)[1..4], *b"PNG");
}

#[test]
fn an_old_server_needs_a_new_connection() {
    let mut gfx = BrowserGraphics::new(Some(true));
    assert!(matches!(gfx.switch(true), Switch::Later));
    gfx.start(1).unwrap();
    let old = CapabilitySet::V8_1 { flags: CapabilitiesV81Flags::AVC420_ENABLED };
    feed(&mut gfx, &[GfxPdu::CapabilitiesConfirm(CapabilitiesConfirmPdu::from_typed(&old))]);
    assert!(gfx.h264);
    assert!(matches!(gfx.switch(false), Switch::Reconnect));
}

#[test]
fn the_server_can_ask_for_the_capabilities_again() {
    let mut gfx = started(true);
    let reset = [0xe0, 0x04, 0x14, 0, 0, 0, 8, 0, 0, 0];
    assert!(matches!(sent(gfx.process(1, &reset).unwrap())[..], [GfxPdu::CapabilitiesAdvertise(_)]));
}

#[test]
fn broken_data_is_an_error_and_not_a_crash() {
    let mut gfx = started(true);
    // A length past the end, a length shorter than the header, half a header.
    for bad in [
        vec![1, 0, 0, 0, 0xff, 0xff, 0xff, 0xff],
        vec![1, 0, 0, 0, 2, 0, 0, 0],
        vec![1, 0, 0],
    ] {
        let mut wire = vec![0xe0, 0x04];
        wire.extend(bad);
        assert!(gfx.process(1, &wire).is_err());
    }
    // Video that isn't what it says is skipped.
    feed(&mut gfx, &[video(Codec1Type::Avc420, vec![9, 0, 0, 0]), video(Codec1Type::Avc444, vec![1])]);
    assert!(batches(&mut gfx).is_empty());
}

#[test]
fn a_flood_without_a_frame_end_is_sent_on() {
    let mut gfx = started(true);
    let big = vec![0u8; MAX_PENDING / 4];
    for _ in 0..4 {
        feed(&mut gfx, &[video(Codec1Type::Avc420, encode_vec(&video_stream(&big)).unwrap())]);
    }
    let all = batches(&mut gfx);
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].1, None);
    assert!(lock(&gfx.commands).data.is_empty());
}
