//! The graphics channel for a browser that decodes H.264 itself. It holds the
//! surfaces, so every command goes to it in order, with the other codecs
//! already decoded here. While someone needs a plain picture (a viewer, a
//! recording) the server is asked to start over without H.264, and the
//! picture is drawn here like in any other session.

use std::sync::{Arc, Mutex, MutexGuard};

use ironrdp::graphics::zgfx;
use ironrdp::pdu::geometry::ExclusiveRectangle;
use ironrdp::pdu::PduResult;
use ironrdp_core::{encode_vec, impl_as_any, Decode as _, ReadCursor};
use ironrdp_dvc::{DvcClientProcessor, DvcMessage, DvcProcessor};
use ironrdp_egfx::client::{BitmapUpdate, GraphicsPipelineClient, GraphicsPipelineHandler, Surface};
use ironrdp_egfx::pdu::{
    Avc420BitmapStream, Avc444BitmapStream, CacheToSurfacePdu, CapabilitiesAdvertisePdu, CapabilitiesV10Flags,
    CapabilitiesV104Flags, CapabilitiesV107Flags, CapabilitiesV81Flags, CapabilitiesV8Flags, CapabilitySet, Codec1Type,
    Encoding, EvictCacheEntryPdu, FrameAcknowledgePdu, GfxPdu, Point, QueueDepth, ResetGraphicsPdu, SolidFillPdu, SurfaceToCachePdu,
    SurfaceToSurfacePdu, WireToSurface1Pdu,
};
use ironrdp_egfx::CHANNEL_NAME;

use crate::encode;
use crate::remotefx::RemoteFx;

const HEADER: usize = 8;
const WIRE_TO_SURFACE_1: u16 = 0x01;
const END_FRAME: u16 = 0x0c;
const MAP_TO_OUTPUT: u16 = 0x0f;
const CAPS_CONFIRM: u16 = 0x13;
/// Not in the specification: the server restarts its graphics and wants the
/// capabilities again.
const CAPS_RESET: u16 = 0x14;
const MAP_TO_SCALED_OUTPUT: u16 = 0x17;
/// From this version on a client may ask the server to start over.
const VERSION_RESTART: u32 = 0x000a_0301;
const AVC_DISABLED: u32 = 0x20;
/// IronRDP's compositor holds no more than this, but its client still decodes
/// for a larger surface or picture and allocates for all of it.
const MAX_SURFACE_PIXELS: usize = 64 * 1024 * 1024;
/// Commands outside a frame are sent on once this many bytes wait.
const MAX_PENDING: usize = 16 * 1024 * 1024;

/// What the browser reads, see src/ui/features/remote-desktop/rdp-graphics.ts.
mod op {
    pub const RESET: u8 = 1;
    pub const CREATE: u8 = 2;
    pub const DELETE: u8 = 3;
    pub const MAP: u8 = 4;
    pub const FILL: u8 = 5;
    pub const COPY: u8 = 6;
    pub const STORE: u8 = 7;
    pub const PAINT: u8 = 8;
    pub const EVICT: u8 = 9;
    pub const IMAGE: u8 = 10;
    pub const VIDEO: u8 = 11;
    pub const END: u8 = 12;
}

/// Which picture a video command carries.
const VIDEO_MAIN: u8 = 0;
const VIDEO_CHROMA_V1: u8 = 1;
const VIDEO_CHROMA_V2: u8 = 2;

pub enum GraphicsEvent {
    /// The server agreed on a mode: H.264 for the browser, or a plain picture.
    Mode { h264: bool, version: u32 },
    Resize { width: u16, height: u16 },
    /// Commands for the browser. `end` is set when they finish a frame.
    Commands { data: Vec<u8>, end: Option<u32> },
    Dirty(ExclusiveRectangle),
    /// The server agreed to start over and then did not really do it.
    Stuck,
}

pub enum Switch {
    /// Nothing to send now; it happens by itself.
    Later,
    Send(u32, Vec<DvcMessage>),
    /// This server can't start over, only a new connection changes it.
    Reconnect,
}

fn lock(list: &Mutex<Commands>) -> MutexGuard<'_, Commands> {
    list.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn area(r: &ExclusiveRectangle) -> usize {
    usize::from(r.right.saturating_sub(r.left)) * usize::from(r.bottom.saturating_sub(r.top))
}

fn union(a: &ExclusiveRectangle, b: &ExclusiveRectangle) -> ExclusiveRectangle {
    ExclusiveRectangle {
        left: a.left.min(b.left),
        top: a.top.min(b.top),
        right: a.right.max(b.right),
        bottom: a.bottom.max(b.bottom),
    }
}

fn overlap(a: &ExclusiveRectangle, b: &ExclusiveRectangle) -> bool {
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/// From 90 on the colours are kept at full size, so edges stay sharp.
const PHOTO_QUALITY: u8 = 90;
/// Smaller ones are not worth any loss.
const PHOTO_MIN_AREA: usize = 128 * 128;

/// Whether most pixels differ from the one next to them. That is true for
/// photos and videos, which are huge as PNG, and not for text and windows.
fn photo(pixels: &[u8], width: usize) -> bool {
    if width < 2 || pixels.len() < PHOTO_MIN_AREA * 4 {
        return false;
    }
    let (mut different, mut all) = (0, 0);
    for row in pixels.chunks_exact(width * 4).step_by(8) {
        different += row.windows(8).step_by(4).filter(|two| two[..3] != two[4..7]).count();
        all += width - 1;
    }
    different * 2 > all
}

struct Tile {
    order: usize,
    rect: ExclusiveRectangle,
    pixels: Vec<u8>,
}

struct Patch {
    rect: ExclusiveRectangle,
    area: usize,
    tiles: Vec<Tile>,
}

/// Commands for the browser, in the server's order. Decoded tiles next to
/// each other become one image.
#[derive(Default)]
struct Commands {
    /// Off while the picture is drawn here.
    on: bool,
    data: Vec<u8>,
    surface: u16,
    patches: Vec<Patch>,
    tiles: usize,
}

impl Commands {
    fn begin(&mut self, code: u8) {
        self.flush_images();
        self.data.push(code);
    }

    fn u16(&mut self, value: u16) {
        self.data.extend_from_slice(&value.to_le_bytes());
    }

    fn u32(&mut self, value: u32) {
        self.data.extend_from_slice(&value.to_le_bytes());
    }

    fn rect(&mut self, r: &ExclusiveRectangle) {
        for value in [r.left, r.top, r.right, r.bottom] {
            self.u16(value);
        }
    }

    fn rects(&mut self, rects: &[ExclusiveRectangle]) {
        self.u32(rects.len() as u32);
        for r in rects {
            self.rect(r);
        }
    }

    fn points(&mut self, points: &[Point]) {
        self.u32(points.len() as u32);
        for p in points {
            self.u16(p.x);
            self.u16(p.y);
        }
    }

    fn bytes(&mut self, bytes: &[u8]) {
        self.u32(bytes.len() as u32);
        self.data.extend_from_slice(bytes);
    }

    fn image(&mut self, surface: u16, rect: &ExclusiveRectangle, pixels: &[u8]) {
        if area(rect) == 0 || pixels.len() < area(rect) * 4 {
            return;
        }
        if surface != self.surface {
            self.flush_images();
            self.surface = surface;
        }
        self.tiles += 1;
        let mut patch = Patch {
            rect: rect.clone(),
            area: area(rect),
            tiles: vec![Tile {
                order: self.tiles,
                rect: rect.clone(),
                pixels: pixels.to_vec(),
            }],
        };
        // Overlapping ones always join, so patches never depend on their order.
        while let Some(at) = self.patches.iter().position(|other| {
            overlap(&other.rect, &patch.rect)
                || area(&union(&other.rect, &patch.rect)) * 2 <= (other.area + patch.area) * 3
        }) {
            let other = self.patches.swap_remove(at);
            patch.rect = union(&patch.rect, &other.rect);
            patch.area += other.area;
            patch.tiles.extend(other.tiles);
        }
        self.patches.push(patch);
    }

    fn flush_images(&mut self) {
        let surface = self.surface;
        for mut patch in std::mem::take(&mut self.patches) {
            let (left, top) = (usize::from(patch.rect.left), usize::from(patch.rect.top));
            let width = usize::from(patch.rect.right) - left;
            let height = usize::from(patch.rect.bottom) - top;
            let mut pixels = vec![0u8; width * height * 4];
            patch.tiles.sort_by_key(|tile| tile.order);
            for tile in &patch.tiles {
                let row = (usize::from(tile.rect.right) - usize::from(tile.rect.left)) * 4;
                for (y, line) in tile.pixels.chunks_exact(row).take(area(&tile.rect) * 4 / row).enumerate() {
                    let at = ((usize::from(tile.rect.top) - top + y) * width + usize::from(tile.rect.left) - left) * 4;
                    let target = &mut pixels[at..at + row];
                    target.copy_from_slice(line);
                    for px in target.chunks_exact_mut(4) {
                        px[3] = 255;
                    }
                }
            }
            let gaps = pixels.chunks_exact(4).any(|px| px[3] == 0);
            let image = if !gaps && photo(&pixels, width) {
                encode::jpeg(&pixels, width * 4, 0, 0, width, height, PHOTO_QUALITY)
            } else {
                encode::png(&pixels, width * 4, 0, 0, width, height, gaps)
            };
            self.data.push(op::IMAGE);
            self.u16(surface);
            self.u16(patch.rect.left);
            self.u16(patch.rect.top);
            self.bytes(&image);
        }
        self.tiles = 0;
    }

    fn video(&mut self, surface: u16, kind: u8, stream: &Avc420BitmapStream<'_>) {
        if stream.data.is_empty() {
            return;
        }
        self.begin(op::VIDEO);
        self.u16(surface);
        self.data.push(kind);
        self.rects(&stream.rectangles);
        self.bytes(stream.data);
    }

    fn take(&mut self) -> Vec<u8> {
        self.flush_images();
        std::mem::take(&mut self.data)
    }
}

/// Hears what IronRDP decoded and did, and writes it down for the browser.
struct Recorder(Arc<Mutex<Commands>>);

impl Recorder {
    fn write(&self, f: impl FnOnce(&mut Commands)) {
        let mut list = lock(&self.0);
        if list.on {
            f(&mut list);
        }
    }
}

impl GraphicsPipelineHandler for Recorder {
    fn on_reset_graphics(&mut self, width: u32, height: u32) {
        self.write(|c| {
            c.begin(op::RESET);
            c.u32(width);
            c.u32(height);
        });
    }

    fn on_surface_created(&mut self, surface: &Surface) {
        self.write(|c| {
            c.begin(op::CREATE);
            c.u16(surface.id);
            c.u16(surface.width);
            c.u16(surface.height);
        });
    }

    fn on_surface_deleted(&mut self, surface_id: u16) {
        self.write(|c| {
            c.begin(op::DELETE);
            c.u16(surface_id);
        });
    }

    fn on_bitmap_updated(&mut self, update: &BitmapUpdate) {
        self.write(|c| c.image(update.surface_id, &update.destination_rectangle, &update.data));
    }

    fn on_solid_fill(&mut self, pdu: &SolidFillPdu) {
        self.write(|c| {
            c.begin(op::FILL);
            c.u16(pdu.surface_id);
            c.data.extend_from_slice(&[pdu.fill_pixel.r, pdu.fill_pixel.g, pdu.fill_pixel.b]);
            c.rects(&pdu.rectangles);
        });
    }

    fn on_surface_to_surface(&mut self, pdu: &SurfaceToSurfacePdu) {
        self.write(|c| {
            c.begin(op::COPY);
            c.u16(pdu.source_surface_id);
            c.u16(pdu.destination_surface_id);
            c.rect(&pdu.source_rectangle);
            c.points(&pdu.destination_points);
        });
    }

    fn on_surface_to_cache(&mut self, pdu: &SurfaceToCachePdu) {
        self.write(|c| {
            c.begin(op::STORE);
            c.u16(pdu.surface_id);
            c.u16(pdu.cache_slot);
            c.rect(&pdu.source_rectangle);
        });
    }

    fn on_cache_to_surface(&mut self, pdu: &CacheToSurfacePdu) {
        self.write(|c| {
            c.begin(op::PAINT);
            c.u16(pdu.cache_slot);
            c.u16(pdu.surface_id);
            c.points(&pdu.destination_points);
        });
    }

    fn on_evict_cache_entry(&mut self, pdu: &EvictCacheEntryPdu) {
        self.write(|c| {
            c.begin(op::EVICT);
            c.u16(pdu.cache_slot);
        });
    }
}

/// The picture while it is drawn here.
#[derive(Default)]
pub struct Canvas {
    pub width: usize,
    pub height: usize,
    pub data: Vec<u8>,
}

impl Canvas {
    pub fn new(width: u16, height: u16) -> Canvas {
        let (width, height) = (usize::from(width), usize::from(height));
        let mut data = vec![0; width * height * 4];
        for px in data.chunks_exact_mut(4) {
            px[3] = 255;
        }
        Canvas { width, height, data }
    }

    fn blit(&mut self, r: &ExclusiveRectangle, pixels: &[u8]) -> bool {
        let row = (usize::from(r.right) - usize::from(r.left)) * 4;
        if usize::from(r.right) > self.width || usize::from(r.bottom) > self.height || area(r) == 0 || pixels.len() < area(r) * 4 || self.data.is_empty() {
            return false;
        }
        for (y, line) in pixels.chunks_exact(row).enumerate() {
            let at = ((usize::from(r.top) + y) * self.width + usize::from(r.left)) * 4;
            self.data[at..at + row].copy_from_slice(line);
        }
        true
    }
}

pub struct BrowserGraphics {
    /// Whether the browser could play H.264 at all.
    able: bool,
    /// What the session wants, what was asked for last, and what is running.
    wanted: bool,
    asked: bool,
    h264: bool,
    waiting: bool,
    /// From starting over to the first whole frame after it.
    unproven: bool,
    version: u32,
    channel: Option<u32>,
    inner: GraphicsPipelineClient,
    commands: Arc<Mutex<Commands>>,
    decompressor: zgfx::Decompressor,
    buffer: Vec<u8>,
    remote_fx: RemoteFx,
    shown: u32,
    pub canvas: Canvas,
    pub events: Vec<GraphicsEvent>,
}

impl_as_any!(BrowserGraphics);

fn pipeline(commands: &Arc<Mutex<Commands>>) -> GraphicsPipelineClient {
    GraphicsPipelineClient::new(Box::new(Recorder(Arc::clone(commands))), None)
}

fn is_video(command: u16, body: &[u8]) -> bool {
    command == WIRE_TO_SURFACE_1 && matches!(body.get(2..4), Some([0x0b | 0x0e | 0x0f, 0]))
}

fn is_remote_fx(command: u16, body: &[u8]) -> bool {
    command == WIRE_TO_SURFACE_1 && body.get(2..4) == Some(&[0x03, 0])
}

fn message(pdu: GfxPdu) -> DvcMessage {
    Box::new(pdu)
}

/// Version 10 and up means H.264 unless it is switched off, and lets the
/// client start over later.
fn capabilities(h264: bool) -> Vec<CapabilitySet> {
    let v81 = if h264 {
        CapabilitiesV81Flags::AVC420_ENABLED
    } else {
        CapabilitiesV81Flags::empty()
    };
    let off = if h264 { 0 } else { AVC_DISABLED };
    let v10 = CapabilitiesV10Flags::SMALL_CACHE | CapabilitiesV10Flags::from_bits_retain(off);
    let v104 = CapabilitiesV104Flags::SMALL_CACHE | CapabilitiesV104Flags::from_bits_retain(off);
    vec![
        CapabilitySet::V8 { flags: CapabilitiesV8Flags::SMALL_CACHE },
        CapabilitySet::V8_1 { flags: CapabilitiesV81Flags::SMALL_CACHE | v81 },
        CapabilitySet::V10 { flags: v10 },
        CapabilitySet::V10_2 { flags: v10 },
        CapabilitySet::V10_4 { flags: v104 },
        CapabilitySet::V10_5 { flags: v104 },
        CapabilitySet::V10_6 { flags: v104 },
        CapabilitySet::V10_7 {
            flags: CapabilitiesV107Flags::SMALL_CACHE | CapabilitiesV107Flags::from_bits_retain(off),
        },
    ]
}

/// Walks the commands as IronRDP will, for what it does not check itself. It
/// skips the padding of a ResetGraphics without looking whether it is there,
/// and panics on the next command.
fn check(pdus: &[u8]) -> PduResult<()> {
    let mut at = ReadCursor::new(pdus);
    while !at.is_empty() {
        let pdu = GfxPdu::decode(&mut at).map_err(|e| ironrdp::pdu::decode_err!(e))?;
        if at.pos() > pdus.len() {
            return Err(ironrdp::pdu::pdu_other_err!("graphics command cut short"));
        }
        let (width, height) = match &pdu {
            GfxPdu::CreateSurface(surface) => (surface.width, surface.height),
            // It only warns about a picture that leaves its surface.
            GfxPdu::WireToSurface1(picture) => {
                let at = &picture.destination_rectangle;
                (at.right.saturating_sub(at.left), at.bottom.saturating_sub(at.top))
            }
            _ => continue,
        };
        if usize::from(width) * usize::from(height) > MAX_SURFACE_PIXELS {
            return Err(ironrdp::pdu::pdu_other_err!("graphics picture too large"));
        }
    }
    Ok(())
}

/// The version and whether H.264 is on, from the server's answer.
fn confirmed(body: &[u8]) -> (u32, bool) {
    let word = |at: usize| {
        body.get(at..at + 4)
            .map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    };
    let (version, flags) = (word(0), word(8));
    let h264 = match version {
        0x0008_0004 => false,
        0x0008_0105 => flags & CapabilitiesV81Flags::AVC420_ENABLED.bits() != 0,
        _ => flags & AVC_DISABLED == 0,
    };
    (version, h264)
}

impl BrowserGraphics {
    /// `h264` is None when the browser can't play it, else whether to start
    /// with it.
    pub fn new(h264: Option<bool>) -> BrowserGraphics {
        let able = h264.is_some();
        let h264 = h264.unwrap_or(false);
        let commands = Arc::new(Mutex::new(Commands::default()));
        BrowserGraphics {
            able,
            wanted: h264,
            asked: h264,
            h264: false,
            waiting: false,
            unproven: false,
            version: 0,
            channel: None,
            inner: pipeline(&commands),
            commands,
            decompressor: zgfx::Decompressor::new(),
            buffer: Vec::new(),
            remote_fx: RemoteFx::default(),
            shown: 0,
            canvas: Canvas::default(),
            events: Vec::new(),
        }
    }

    fn advertise(&mut self) -> DvcMessage {
        self.asked = self.wanted;
        self.waiting = true;
        let mut sets = capabilities(self.asked);
        if !self.able {
            sets.truncate(1);
        }
        message(GfxPdu::CapabilitiesAdvertise(CapabilitiesAdvertisePdu::from_typed(&sets)))
    }

    /// Asks the server to start over, with or without H.264. Also how a
    /// browser that lost its picture gets a whole new one.
    pub fn switch(&mut self, h264: bool) -> Switch {
        self.wanted = h264;
        let Some(channel) = self.channel else {
            return Switch::Later;
        };
        if self.waiting {
            return Switch::Later;
        }
        if self.version < VERSION_RESTART {
            return Switch::Reconnect;
        }
        let messages = vec![self.advertise()];
        self.unproven = true;
        Switch::Send(channel, messages)
    }

    /// The browser drew a frame. The server sends no more than a few ahead.
    pub fn frame_done(&mut self, frame_id: u32) -> Option<(u32, Vec<DvcMessage>)> {
        if !self.h264 {
            return None;
        }
        self.shown = self.shown.wrapping_add(1);
        let ack = GfxPdu::FrameAcknowledge(FrameAcknowledgePdu {
            queue_depth: QueueDepth::Unavailable,
            frame_id,
            total_frames_decoded: self.shown,
        });
        Some((self.channel?, vec![message(ack)]))
    }

    fn confirm(&mut self, body: &[u8]) -> Option<DvcMessage> {
        let (version, h264) = confirmed(body);
        self.version = version;
        self.waiting = false;
        self.h264 = h264;
        self.shown = 0;
        // Nothing from before counts any more, on both sides.
        self.inner = pipeline(&self.commands);
        *lock(&self.commands) = Commands { on: h264, ..Commands::default() };
        self.events.push(GraphicsEvent::Mode { h264, version });
        (self.wanted != self.asked).then(|| self.advertise())
    }

    /// Windows doesn't repeat the screen size when it starts over.
    fn keep_size(&mut self, channel: u32, out: &mut Vec<DvcMessage>) -> PduResult<()> {
        if self.h264 || self.canvas.width == 0 {
            return Ok(());
        }
        let reset = GfxPdu::ResetGraphics(ResetGraphicsPdu {
            width: self.canvas.width as u32,
            height: self.canvas.height as u32,
            monitors: Vec::new(),
        });
        let bytes = encode_vec(&reset).map_err(|e| ironrdp::pdu::encode_err!(e))?;
        self.pass(channel, &bytes, out)
    }

    fn pass(&mut self, channel: u32, pdus: &[u8], out: &mut Vec<DvcMessage>) -> PduResult<()> {
        if pdus.is_empty() {
            return Ok(());
        }
        check(pdus)?;
        let answers = self.inner.process(channel, &zgfx::wrap_uncompressed(pdus))?;
        // With H.264 the browser decides when a frame is done.
        if !self.h264 {
            out.extend(answers);
        }
        Ok(())
    }

    fn video(&mut self, body: &[u8]) {
        let Ok(pdu) = WireToSurface1Pdu::decode(&mut ReadCursor::new(body)) else {
            return;
        };
        let mut data = ReadCursor::new(&pdu.bitmap_data);
        let mut list = lock(&self.commands);
        if pdu.codec_id == Codec1Type::Avc420 {
            if let Ok(stream) = Avc420BitmapStream::decode(&mut data) {
                list.video(pdu.surface_id, VIDEO_MAIN, &stream);
            }
            return;
        }
        let Ok(stream) = Avc444BitmapStream::decode(&mut data) else {
            return;
        };
        let chroma = if pdu.codec_id == Codec1Type::Avc444 {
            VIDEO_CHROMA_V1
        } else {
            VIDEO_CHROMA_V2
        };
        let first = if stream.encoding == Encoding::CHROMA { chroma } else { VIDEO_MAIN };
        list.video(pdu.surface_id, first, &stream.stream1);
        if let Some(second) = &stream.stream2 {
            list.video(pdu.surface_id, chroma, second);
        }
    }

    fn map(&mut self, body: &[u8]) {
        let mut list = lock(&self.commands);
        list.begin(op::MAP);
        // Id, two reserved bytes, position and, when scaled, the size.
        list.data.extend_from_slice(&body[..2]);
        list.data.extend_from_slice(&body[4..12]);
        match body.get(12..20) {
            Some(size) => list.data.extend_from_slice(size),
            None => list.data.extend_from_slice(&[0; 8]),
        }
    }

    fn send_commands(&mut self, end: Option<u32>) {
        let mut list = lock(&self.commands);
        if let Some(id) = end {
            list.begin(op::END);
            list.u32(id);
        }
        let data = list.take();
        drop(list);
        if !data.is_empty() {
            self.events.push(GraphicsEvent::Commands { data, end });
        }
    }

    fn drain(&mut self) {
        if let Some((width, height)) = self.inner.take_output_reset() {
            if self.h264 {
                // The browser has the pixels, only the size is known here.
                self.canvas = Canvas { width: width.into(), height: height.into(), data: Vec::new() };
            } else {
                self.canvas = Canvas::new(width, height);
            }
            self.events.push(GraphicsEvent::Resize { width, height });
        }
        for update in self.inner.drain_output() {
            if self.canvas.blit(&update.region, &update.data) {
                self.events.push(GraphicsEvent::Dirty(update.region));
            }
        }
    }

    fn stuck(&mut self) {
        self.unproven = false;
        self.events.push(GraphicsEvent::Stuck);
    }

    fn handle(&mut self, channel: u32, buffer: &[u8]) -> PduResult<Vec<DvcMessage>> {
        match self.read(channel, buffer) {
            // FreeRDP's server draws on the surfaces it had before.
            Err(_) if self.unproven && !self.waiting => {
                self.stuck();
                Ok(Vec::new())
            }
            result => result,
        }
    }

    fn read(&mut self, channel: u32, buffer: &[u8]) -> PduResult<Vec<DvcMessage>> {
        let mut out = Vec::new();
        let (mut run, mut at) = (0, 0);
        while at < buffer.len() {
            let Some(header) = buffer.get(at..at + HEADER) else {
                break;
            };
            let command = u16::from_le_bytes([header[0], header[1]]);
            let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
            let Some(pdu) = buffer.get(at..at.saturating_add(length)).filter(|_| length >= HEADER) else {
                break;
            };
            let body = &pdu[HEADER..];
            let next = at + length;
            let ours = match command {
                CAPS_CONFIRM | CAPS_RESET => true,
                WIRE_TO_SURFACE_1 => is_remote_fx(command, body) || self.h264 && is_video(command, body),
                // Not mapped in IronRDP, so it draws no picture nobody sees.
                MAP_TO_OUTPUT => self.h264 && body.len() >= 12,
                MAP_TO_SCALED_OUTPUT => self.h264 && body.len() >= 20,
                END_FRAME => self.h264 && body.len() >= 4,
                _ => false,
            };
            // Windows does this when a policy asks for AVC444.
            if self.unproven && !self.h264 && !self.waiting && is_video(command, body) {
                self.stuck();
            }
            if !ours {
                at = next;
                continue;
            }
            self.pass(channel, &buffer[run..at], &mut out)?;
            run = next;
            at = next;
            match command {
                CAPS_CONFIRM => {
                    out.extend(self.confirm(body));
                    self.pass(channel, pdu, &mut out)?;
                    self.keep_size(channel, &mut out)?;
                }
                CAPS_RESET => out.push(self.advertise()),
                WIRE_TO_SURFACE_1 if is_remote_fx(command, body) => {
                    let id = u16::from_le_bytes([body[0], body[1]]);
                    // IronRDP says what is wrong with an unknown surface.
                    match self.inner.get_surface(id).map(|s| (s.width, s.height)) {
                        Some(size) => {
                            let pictures = self.remote_fx.uncompressed(body, size);
                            self.pass(channel, &pictures, &mut out)?;
                        }
                        None => self.pass(channel, pdu, &mut out)?,
                    }
                }
                WIRE_TO_SURFACE_1 => self.video(body),
                END_FRAME => {
                    self.pass(channel, pdu, &mut out)?;
                    self.drain();
                    self.send_commands(Some(u32::from_le_bytes([body[0], body[1], body[2], body[3]])));
                }
                _ => self.map(body),
            }
        }
        // Whatever is left, a broken one included: IronRDP knows what to say.
        self.pass(channel, &buffer[run..], &mut out)?;
        self.drain();
        if self.h264 && lock(&self.commands).data.len() > MAX_PENDING {
            self.send_commands(None);
        }
        Ok(out)
    }
}

impl DvcProcessor for BrowserGraphics {
    fn channel_name(&self) -> &str {
        CHANNEL_NAME
    }

    fn start(&mut self, channel_id: u32) -> PduResult<Vec<DvcMessage>> {
        self.channel = Some(channel_id);
        Ok(vec![self.advertise()])
    }

    fn close(&mut self, _channel_id: u32) {
        self.channel = None;
        self.waiting = false;
    }

    fn process(&mut self, channel_id: u32, payload: &[u8]) -> PduResult<Vec<DvcMessage>> {
        let mut buffer = std::mem::take(&mut self.buffer);
        buffer.clear();
        self.decompressor
            .decompress(payload, &mut buffer)
            .map_err(|e| ironrdp::pdu::decode_err!(e))?;
        let out = self.handle(channel_id, &buffer);
        buffer.shrink_to(1024 * 1024);
        self.buffer = buffer;
        out
    }
}

impl DvcClientProcessor for BrowserGraphics {}

#[cfg(test)]
#[path = "graphics_tests.rs"]
mod tests;
