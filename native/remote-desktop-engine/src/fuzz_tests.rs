//! Broken and odd input for the parts of the engine that read server bytes
//! themselves. The TypeScript fuzz tests run the built module; this one runs
//! natively, where a panic can be caught and overflows are checked.
//!
//! A few hundred inputs per target with a fixed seed. With FUZZ_MINUTES set the
//! targets share that time on random seeds (run with --test-threads=1). Inputs
//! that broke something go in fuzz-findings/<target>/ and always run.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Write as _;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use ironrdp::graphics::zgfx;
use ironrdp::pdu::geometry::ExclusiveRectangle;
use ironrdp_core::{encode_vec, Encode};
use ironrdp_dvc::DvcProcessor as _;
use ironrdp_egfx::pdu::*;
use ironrdp_svc::SvcProcessor as _;

use crate::graphics::BrowserGraphics;

const TARGETS: u64 = 9;
const RUNS: u64 = 300;
const MAX_BYTES: usize = 256 * 1024;
const SLOW: Duration = Duration::from_secs(5);
const HUNG: Duration = Duration::from_secs(30);

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }

    fn pick<T: Copy>(&mut self, list: &[T]) -> T {
        list[self.below(list.len())]
    }

    fn bytes(&mut self, max: usize) -> Vec<u8> {
        (0..self.below(max)).map(|_| self.next() as u8).collect()
    }

    /// Mostly small, sometimes an edge of the field.
    fn size(&mut self) -> u16 {
        match self.below(8) {
            0 => self.pick(&[0, 1, 0x7fff, 0x8000, 0xffff, 16384, 16385, 4096]),
            1 => self.next() as u16,
            _ => self.below(96) as u16,
        }
    }
}

fn mutate(rng: &mut Rng, sample: &[u8], other: &[u8]) -> Vec<u8> {
    let mut out = sample.to_vec();
    for _ in 0..1 + rng.below(6) {
        let at = rng.below(out.len() + 1);
        let length = (1 + rng.below(64)).min(out.len() - at);
        match rng.below(8) {
            0 if at < out.len() => out[at] ^= 1 << rng.below(8),
            1 => {
                // A length or count field, either way round.
                let width = rng.pick(&[1usize, 2, 4]);
                let value = rng.pick(&[0u32, 1, 0x7f, 0x80, 0xff, 0x7fff, 0xffff, 0x10000, 0x7fff_ffff, 0xffff_ffff]);
                if at + width <= out.len() {
                    let bytes = if rng.below(2) == 0 {
                        value.to_le_bytes()[..width].to_vec()
                    } else {
                        value.to_be_bytes()[4 - width..].to_vec()
                    };
                    out[at..at + width].copy_from_slice(&bytes);
                }
            }
            2 => {
                out.drain(at..at + length);
            }
            3 => {
                let piece = out[at..at + length].to_vec();
                let times = 1 + rng.below(64);
                out.splice(at..at, piece.repeat(times));
            }
            4 => {
                let piece = rng.bytes(12);
                out.splice(at..at, piece);
            }
            5 => out.truncate(at),
            6 => {
                out.truncate(at);
                out.extend_from_slice(&other[rng.below(other.len() + 1)..]);
            }
            _ => {}
        }
        out.truncate(MAX_BYTES);
    }
    out
}

fn out_dir() -> PathBuf {
    std::env::var_os("FUZZ_OUT").map_or_else(|| std::env::temp_dir().join("termix-fuzz"), PathBuf::from)
}

fn name_of(input: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    input.hash(&mut hasher);
    format!("{:016x}.bin", hasher.finish())
}

fn record(line: &str) {
    let _ = std::fs::create_dir_all(out_dir());
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(out_dir().join("summary.jsonl")) {
        let _ = writeln!(file, "{line}");
    }
}

fn fuzz(name: &str, samples: &[Vec<u8>], make: Option<fn(&mut Rng) -> Vec<u8>>, run: fn(&[u8])) {
    let minutes: f64 = std::env::var("FUZZ_MINUTES").ok().and_then(|m| m.parse().ok()).unwrap_or(0.0);
    let seed = match std::env::var("FUZZ_SEED").ok().and_then(|s| s.parse().ok()) {
        Some(seed) => seed,
        None if minutes > 0.0 => SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() as u64 >> 8,
        None => 1,
    };

    // Kept on disk while it runs: a failed allocation or a stack overflow ends
    // the process before anything else can be written.
    let folder = out_dir().join(name);
    std::fs::create_dir_all(&folder).unwrap();
    let current = folder.join("current.bin");
    let running = Arc::new(Mutex::new(Some((0u64, Instant::now()))));
    let watched = Arc::downgrade(&running);
    let watched_name = name.to_owned();
    std::thread::spawn(move || {
        while let Some(running) = watched.upgrade() {
            if running.lock().unwrap().is_some_and(|(_, since)| since.elapsed() > HUNG) {
                record(&format!("{{\"name\":\"{watched_name}\",\"ok\":false,\"hang\":true}}"));
                eprintln!("fuzz {watched_name} hung on one input");
                std::process::abort();
            }
            drop(running);
            std::thread::sleep(Duration::from_millis(500));
        }
    });

    let once = |input: &[u8]| -> Result<(), String> {
        std::fs::write(&current, input).unwrap();
        let started = Instant::now();
        if let Some(slot) = running.lock().unwrap().as_mut() {
            *slot = (slot.0 + 1, started);
        }
        catch_unwind(AssertUnwindSafe(|| run(input))).map_err(|cause| {
            let text = cause.downcast_ref::<String>().map(String::as_str);
            text.or_else(|| cause.downcast_ref::<&str>().copied()).unwrap_or("panic").to_owned()
        })?;
        let took = started.elapsed();
        if took > SLOW {
            return Err(format!("took {} ms", took.as_millis()));
        }
        Ok(())
    };

    let saved = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fuzz-findings").join(name);
    for entry in std::fs::read_dir(saved).into_iter().flatten().flatten() {
        if let Err(error) = once(&std::fs::read(entry.path()).unwrap()) {
            panic!("fuzz {name}, saved finding {:?}: {error}", entry.file_name());
        }
    }

    let started = Instant::now();
    let budget = Duration::from_secs_f64(minutes * 60.0 / TARGETS as f64);
    let mut rng = Rng(seed | 1);
    let mut runs = 0;
    for sample in samples {
        once(sample).unwrap_or_else(|error| panic!("fuzz {name}, a good sample: {error}"));
    }
    while if minutes > 0.0 { started.elapsed() < budget } else { runs < RUNS } {
        runs += 1;
        let sample = &samples[rng.below(samples.len())];
        let other = &samples[rng.below(samples.len())];
        let input = match (make, rng.below(8)) {
            (Some(make), 0..=2) => make(&mut rng),
            (Some(make), 3) => {
                let made = make(&mut rng);
                mutate(&mut rng, &made, other)
            }
            (_, 4) => rng.bytes(600),
            _ => mutate(&mut rng, sample, other),
        };
        if let Err(error) = once(&input) {
            let file = folder.join(name_of(&input));
            std::fs::write(&file, &input).unwrap();
            record(&format!("{{\"name\":\"{name}\",\"ok\":false,\"runs\":{runs},\"seed\":{seed}}}"));
            panic!(
                "fuzz {name} broke after {runs} runs (seed {seed}), input saved in {}. Copy it to \
                 native/remote-desktop-engine/fuzz-findings/{name}/ and fix it.\n{error}",
                file.display()
            );
        }
    }
    let _ = std::fs::remove_file(&current);
    record(&format!(
        "{{\"name\":\"{name}\",\"ok\":true,\"runs\":{runs},\"seconds\":{},\"seed\":{seed}}}",
        started.elapsed().as_secs()
    ));
}

fn rect(rng: &mut Rng) -> ExclusiveRectangle {
    let (left, top) = (rng.size(), rng.size());
    let (mut width, mut height) = (rng.size(), rng.size());
    // Long thin ones, which sit far apart and across each other.
    match rng.below(6) {
        0 => height = 1,
        1 => width = 1,
        _ => {}
    }
    ExclusiveRectangle {
        left,
        top,
        right: left.saturating_add(width),
        bottom: top.saturating_add(height),
    }
}

fn points(rng: &mut Rng) -> Vec<Point> {
    (0..rng.below(5)).map(|_| Point { x: rng.size(), y: rng.size() }).collect()
}

/// One graphics command with values that are often just past what fits.
fn command(rng: &mut Rng) -> GfxPdu {
    let surface_id = rng.below(3) as u16;
    let cache_slot = rng.pick(&[0, 1, 2, 25_600, 0xffff]);
    let timestamp = Timestamp { milliseconds: 0, seconds: 0, minutes: 0, hours: 0 };
    match rng.below(15) {
        0 => GfxPdu::ResetGraphics(ResetGraphicsPdu {
            width: u32::from(rng.size()),
            height: u32::from(rng.size()),
            monitors: vec![],
        }),
        1 => GfxPdu::CreateSurface(CreateSurfacePdu {
            surface_id,
            width: rng.size(),
            height: rng.size(),
            pixel_format: PixelFormat::XRgb,
        }),
        2 => GfxPdu::DeleteSurface(DeleteSurfacePdu { surface_id }),
        3 => GfxPdu::MapSurfaceToOutput(MapSurfaceToOutputPdu {
            surface_id,
            output_origin_x: u32::from(rng.size()),
            output_origin_y: u32::from(rng.size()),
        }),
        4 => GfxPdu::StartFrame(StartFramePdu { timestamp, frame_id: rng.next() as u32 }),
        5 => GfxPdu::EndFrame(EndFramePdu { frame_id: rng.next() as u32 }),
        6 => GfxPdu::SolidFill(SolidFillPdu {
            surface_id,
            fill_pixel: Color { b: 3, g: 2, r: 1, xa: 0 },
            rectangles: (0..rng.below(4)).map(|_| rect(rng)).collect(),
        }),
        7 => GfxPdu::SurfaceToSurface(SurfaceToSurfacePdu {
            source_surface_id: surface_id,
            destination_surface_id: rng.below(3) as u16,
            source_rectangle: rect(rng),
            destination_points: points(rng),
        }),
        8 => GfxPdu::SurfaceToCache(SurfaceToCachePdu {
            surface_id,
            cache_key: rng.next(),
            cache_slot,
            source_rectangle: rect(rng),
        }),
        9 => GfxPdu::CacheToSurface(CacheToSurfacePdu { cache_slot, surface_id, destination_points: points(rng) }),
        10 => GfxPdu::EvictCacheEntry(EvictCacheEntryPdu { cache_slot }),
        11 => GfxPdu::CapabilitiesConfirm(CapabilitiesConfirmPdu::from_typed(&CapabilitySet::V10_7 {
            flags: CapabilitiesV107Flags::from_bits_retain(rng.pick(&[0, 0x20])),
        })),
        _ => {
            let destination_rectangle = rect(rng);
            let area = usize::from(destination_rectangle.right - destination_rectangle.left)
                * usize::from(destination_rectangle.bottom - destination_rectangle.top);
            let codec_id = rng.pick(&[
                Codec1Type::Uncompressed,
                Codec1Type::Uncompressed,
                Codec1Type::Uncompressed,
                Codec1Type::RemoteFx,
                Codec1Type::Avc420,
                Codec1Type::Avc444,
                Codec1Type::Avc444v2,
                Codec1Type::Planar,
                Codec1Type::ClearCodec,
                Codec1Type::Alpha,
            ]);
            let bitmap_data = match codec_id {
                Codec1Type::Uncompressed if area <= 20_000 => vec![rng.next() as u8; area * 4],
                _ => rng.bytes(200),
            };
            GfxPdu::WireToSurface1(WireToSurface1Pdu {
                surface_id,
                codec_id,
                pixel_format: PixelFormat::XRgb,
                destination_rectangle,
                bitmap_data,
            })
        }
    }
}

fn wire<T: Encode>(pdus: &[T]) -> Vec<u8> {
    pdus.iter().flat_map(|pdu| encode_vec(pdu).unwrap()).collect()
}

/// A whole short session: surfaces first, then random commands.
fn session(rng: &mut Rng) -> Vec<u8> {
    let (width, height) = (rng.size().saturating_add(64), rng.size().saturating_add(64));
    let mut pdus = vec![
        GfxPdu::ResetGraphics(ResetGraphicsPdu { width: 640, height: 480, monitors: vec![] }),
        GfxPdu::CreateSurface(CreateSurfacePdu { surface_id: 0, width, height, pixel_format: PixelFormat::XRgb }),
        GfxPdu::CreateSurface(CreateSurfacePdu { surface_id: 1, width: 64, height: 64, pixel_format: PixelFormat::XRgb }),
        GfxPdu::MapSurfaceToOutput(MapSurfaceToOutputPdu { surface_id: 0, output_origin_x: 0, output_origin_y: 0 }),
    ];
    for _ in 0..rng.below(24) {
        pdus.push(command(rng));
    }
    wire(&pdus)
}

/// The graphics channel after the server agreed, with and without H.264.
fn graphics(input: &[u8], compressed: bool) {
    for h264 in [true, false] {
        let mut gfx = BrowserGraphics::new(Some(h264));
        gfx.start(1).unwrap();
        let off = if h264 { 0 } else { 0x20 };
        let confirm = [GfxPdu::CapabilitiesConfirm(CapabilitiesConfirmPdu::from_typed(&CapabilitySet::V10_7 {
            flags: CapabilitiesV107Flags::from_bits_retain(off),
        }))];
        gfx.process(1, &zgfx::wrap_uncompressed(&wire(&confirm))).unwrap();
        let payload = if compressed { input.to_vec() } else { zgfx::wrap_uncompressed(input) };
        let _ = gfx.process(1, &payload);
        let _ = gfx.frame_done(1);
        gfx.events.clear();
        let _ = gfx.switch(!h264);
    }
}

fn graphics_samples() -> Vec<Vec<u8>> {
    let mut rng = Rng(7);
    (0..24).map(|_| session(&mut rng)).collect()
}

#[test]
fn graphics_commands() {
    fuzz("graphics-commands", &graphics_samples(), Some(session), |input| graphics(input, false));
}

#[test]
fn graphics_compressed() {
    let samples: Vec<Vec<u8>> = graphics_samples().iter().map(|s| zgfx::wrap_uncompressed(s)).collect();
    fuzz("graphics-compressed", &samples, None, |input| graphics(input, true));
}

#[test]
fn server_redirect() {
    let field = |bytes: &[u8]| [&(bytes.len() as u32).to_le_bytes()[..], bytes].concat();
    let mut packet = vec![0x00, 0x04, 0, 0, 0, 0, 0, 0];
    packet.extend(0x1_d91fu32.to_le_bytes());
    for _ in 0..12 {
        packet.extend(field(b"a\0b\0c\0\0\0\x01\0\0\0\x02\0\0\0d\0"));
    }
    let mut share = vec![0, 0, 0x1a, 0x00, 0xea, 0x03, 0, 0];
    share.extend(&packet);
    let mut frame = vec![3, 0, 0, 0, 0x02, 0xf0, 0x80, 0x68, 0x00, 0x01, 0x03, 0xeb, 0x70];
    frame.extend([0x80 | (share.len() >> 8) as u8, share.len() as u8]);
    frame.extend(share);
    fuzz("redirect", &[frame], None, |input| {
        crate::redirect::parse_frame(input);
    });
}

#[test]
fn rdstls_answers() {
    let samples = [vec![1, 0, 1, 0, 1, 0, 3, 0], vec![1, 0, 4, 0, 1, 0, 0x2e, 5, 0, 0]];
    fuzz("rdstls", &samples, None, |input| {
        let _ = crate::rdstls::read_capabilities(input);
        let _ = crate::rdstls::read_response(input);
    });
}

#[test]
fn rail_messages() {
    use ironrdp_rail::pdu::{HandshakePdu, RailPdu};
    let samples = [
        encode_vec(&RailPdu::Handshake(HandshakePdu { build_number: 7601 })).unwrap(),
        // An execute result saying the program was not found.
        vec![0x80, 0, 0x10, 0, 3, 0, 3, 0, 2, 0, 0, 0, 0, 0, 0, 0],
    ];
    fuzz("rail", &samples, None, |input| {
        let mut rail = crate::rail::RailApp::new("||app".into(), String::new(), String::new(), 800, 600);
        let _ = rail.process(input);
    });
}

/// Messages one after the other, each behind its length.
fn microphone_session(messages: &[&[u8]]) -> Vec<u8> {
    messages.iter().flat_map(|m| [&(m.len() as u16).to_le_bytes()[..], m].concat()).collect()
}

#[test]
fn microphone_messages() {
    let stereo: &[u8] = &[1, 0, 2, 0, 0x44, 0xac, 0, 0, 0x10, 0xb1, 2, 0, 4, 0, 16, 0, 0, 0];
    let formats = [&[2, 1, 0, 0, 0, 0, 0, 0, 0][..], stereo].concat();
    let open = [&[3, 0, 8, 0, 0, 0, 0, 0, 0][..], stereo].concat();
    let samples = [
        microphone_session(&[&[1, 1, 0, 0, 0], &formats, &open]),
        microphone_session(&[&[1, 2, 0, 0, 0], &formats, &open, &[7, 0, 0, 0, 0], &formats, &open]),
    ];
    fuzz("microphone", &samples, None, |input| {
        let microphone = crate::microphone::Microphone::default();
        let mut channel = microphone.channel();
        channel.start(1).unwrap();
        let mut rest = input;
        while let [low, high, tail @ ..] = rest {
            let (message, after) = tail.split_at(usize::from(u16::from_le_bytes([*low, *high])).min(tail.len()));
            channel.process(1, message).unwrap();
            microphone.push(&[0; 5000]);
            rest = after;
        }
        channel.close(1);
        assert!(microphone.push(&[0; 5000]).is_empty());
    });
}

/// One grey 64x64 RemoteFX tile with its headers, as a surface command body.
fn remote_fx_picture() -> Vec<u8> {
    use ironrdp_graphics::rfx_encode_component;
    use ironrdp_pdu::codecs::rfx::*;

    let quant = Quant { ll3: 6, lh3: 6, hl3: 6, hh3: 6, lh2: 6, hl2: 6, hh2: 6, lh1: 6, hl1: 6, hh1: 6 };
    let entropy_algorithm = EntropyAlgorithm::Rlgr3;
    let component = |level: i16| {
        let mut out = vec![0; 8192];
        let size = rfx_encode_component(&mut [level; 4096], &mut out, &quant, entropy_algorithm).unwrap();
        out.truncate(size);
        out
    };
    let (y, zero) = (component(72 << 5), component(0));
    let rectangles = vec![RfxRectangle { x: 1, y: 2, width: 30, height: 20 }];
    let blocks = [
        Block::Sync(SyncPdu),
        Block::CodecVersions(CodecVersionsPdu),
        Block::Channels(ChannelsPdu(vec![RfxChannel { width: 64, height: 64 }])),
        Block::CodecChannel(CodecChannel::Context(ContextPdu { flags: OperatingMode::IMAGE_MODE, entropy_algorithm })),
        Block::CodecChannel(CodecChannel::FrameBegin(FrameBeginPdu { index: 0, number_of_regions: 1 })),
        Block::CodecChannel(CodecChannel::Region(RegionPdu { rectangles })),
        Block::CodecChannel(CodecChannel::TileSet(TileSetPdu {
            entropy_algorithm,
            quants: vec![quant.clone()],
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
        })),
        Block::CodecChannel(CodecChannel::FrameEnd(FrameEndPdu)),
    ];
    encode_vec(&WireToSurface1Pdu {
        surface_id: 0,
        codec_id: Codec1Type::RemoteFx,
        pixel_format: PixelFormat::XRgb,
        destination_rectangle: ExclusiveRectangle { left: 10, top: 20, right: 74, bottom: 84 },
        bitmap_data: blocks.iter().flat_map(|b| encode_vec(b).unwrap()).collect(),
    })
    .unwrap()
}

#[test]
fn remote_fx_pictures() {
    fuzz("remotefx", &[remote_fx_picture()], None, |input| {
        let mut fx = crate::remotefx::RemoteFx::default();
        // Twice: the second one meets the state the first one left.
        for _ in 0..2 {
            fx.uncompressed(input, (100, 100));
        }
    });
}

fn picture_png() -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, 9, 7);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().unwrap();
    writer.write_image_data(&[99; 9 * 7 * 4]).unwrap();
    writer.finish().unwrap();
    out
}

#[test]
fn clipboard_bitmaps() {
    use ironrdp::cliprdr::pdu::ClipboardFormatId;
    let samples: Vec<Vec<u8>> = [ClipboardFormatId::CF_DIB, ClipboardFormatId::CF_DIBV5]
        .into_iter()
        .map(|format| crate::clipboard::png_to_bitmap(&picture_png(), format).unwrap())
        .collect();
    fuzz("clipboard-bitmap", &samples, None, |input| {
        for v5 in [false, true] {
            crate::clipboard::bitmap_to_png(input, v5);
        }
    });
}

#[test]
fn jpeg_pictures() {
    let mut surface = crate::surface::Surface::new(24, 16);
    surface.fill(3, 3, 9, 9, 0x8040_20ff);
    let samples = [surface.encode_jpeg(0, 0, 24, 16, 80)];
    fuzz("jpeg", &samples, None, |input| {
        let mut surface = crate::surface::Surface::new(64, 64);
        crate::codec::decode_jpeg_into(&mut surface, 1, 1, input);
    });
}
