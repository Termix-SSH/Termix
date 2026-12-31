//! The browser's microphone on the AUDIO_INPUT channel (MS-RDPEAI). IronRDP
//! speaks the protocol; this picks the formats and cuts the sound from JS into
//! the packets the server asked for. PCM only.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use ironrdp_core::impl_as_any;
use ironrdp_dvc::{DvcChannelListener, DvcClientProcessor, DvcMessage, DvcProcessor, DynamicChannelId};
use ironrdp_pdu::PduResult;
use ironrdp_rdpeai::client::{AudioPacketSink, RdpeaiCaptureHandler, RdpeaiClient};
use ironrdp_rdpeai::pdu::OpenReplyPdu;
use ironrdp_rdpeai::{AudioFormat, WaveFormat, CHANNEL_NAME};
use ironrdp_svc::SvcMessage;

use crate::sound::pcm;

/// Best first. Voice needs no more than one channel, xrdp only takes stereo.
const FORMATS: [(u32, u16); 9] = [
    (48000, 1),
    (44100, 1),
    (48000, 2),
    (44100, 2),
    (32000, 1),
    (22050, 1),
    (16000, 1),
    (22050, 2),
    (16000, 2),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MicrophoneEvent {
    /// The remote side listens and wants this.
    Open { rate: u32, channels: u16 },
    Closed,
    /// It sent something that makes no sense, which was skipped.
    Bad,
}

struct Capture {
    sink: AudioPacketSink,
    frames: usize,
    packet: usize,
}

#[derive(Default)]
struct State {
    capture: Option<Capture>,
    pending: Vec<u8>,
    events: Vec<MicrophoneEvent>,
}

/// One session's microphone, shared by the channel and the client.
#[derive(Clone, Default)]
pub struct Microphone {
    state: Arc<Mutex<State>>,
    outbox: Arc<Mutex<Vec<SvcMessage>>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Microphone {
    pub fn channel(&self) -> MicrophoneChannel {
        let outbox = Arc::clone(&self.outbox);
        let handler = Handler {
            formats: FORMATS.iter().map(|(rate, channels)| pcm(*rate, *channels)).collect(),
            state: Arc::clone(&self.state),
        };
        MicrophoneChannel {
            client: RdpeaiClient::new(
                Box::new(handler),
                Box::new(move |_, messages| {
                    lock(&outbox).extend(messages);
                    Ok(())
                }),
            ),
            state: Arc::clone(&self.state),
        }
    }

    pub fn take_events(&self) -> Vec<MicrophoneEvent> {
        std::mem::take(&mut lock(&self.state).events)
    }

    /// Sound in the format of the last open. Returns what goes to the server.
    pub fn push(&self, data: &[u8]) -> Vec<SvcMessage> {
        let mut state = lock(&self.state);
        let State { capture, pending, .. } = &mut *state;
        let Some(capture) = capture else {
            return Vec::new();
        };
        pending.extend_from_slice(data);
        let whole = pending.len() - pending.len() % capture.packet;
        for packet in pending[..whole].chunks_exact(capture.packet) {
            (capture.sink)(packet.to_vec());
        }
        pending.drain(..whole);
        std::mem::take(&mut *lock(&self.outbox))
    }
}

struct Handler {
    formats: Vec<AudioFormat>,
    state: Arc<Mutex<State>>,
}

fn usable(format: &AudioFormat) -> bool {
    format.format == WaveFormat::PCM && format.bits_per_sample == 16 && matches!(format.n_channels, 1 | 2)
}

fn open_event(format: &AudioFormat) -> MicrophoneEvent {
    MicrophoneEvent::Open {
        rate: format.n_samples_per_sec,
        channels: format.n_channels,
    }
}

impl RdpeaiCaptureHandler for Handler {
    fn supported_formats(&self) -> &[AudioFormat] {
        &self.formats
    }

    // The capture format only says how long a packet is. What goes out is the
    // agreed format, as FreeRDP does.
    fn open(&mut self, capture: &AudioFormat, encode: &AudioFormat, packet_size: usize, sink: AudioPacketSink) -> i32 {
        let frames = packet_size / (usize::from(capture.n_channels).max(1) * 2);
        if frames == 0 || !usable(encode) {
            return OpenReplyPdu::E_FAIL;
        }
        let mut state = lock(&self.state);
        state.pending.clear();
        state.capture = Some(Capture {
            sink,
            frames,
            packet: frames * usize::from(encode.n_channels) * 2,
        });
        state.events.push(open_event(encode));
        OpenReplyPdu::S_OK
    }

    fn set_format(&mut self, encode: &AudioFormat, _packet_size: usize) -> bool {
        let mut state = lock(&self.state);
        let Some(capture) = state.capture.as_mut().filter(|_| usable(encode)) else {
            return false;
        };
        capture.packet = capture.frames * usize::from(encode.n_channels) * 2;
        state.pending.clear();
        state.events.push(open_event(encode));
        true
    }

    fn close(&mut self) {
        let mut state = lock(&self.state);
        state.pending.clear();
        if state.capture.take().is_some() {
            state.events.push(MicrophoneEvent::Closed);
        }
    }
}

/// The channel. A message it cannot read is skipped instead of ending the
/// whole session.
pub struct MicrophoneChannel {
    client: RdpeaiClient,
    state: Arc<Mutex<State>>,
}

impl_as_any!(MicrophoneChannel);

impl DvcProcessor for MicrophoneChannel {
    fn channel_name(&self) -> &str {
        CHANNEL_NAME
    }

    fn start(&mut self, channel_id: u32) -> PduResult<Vec<DvcMessage>> {
        self.client.start(channel_id)
    }

    fn process(&mut self, channel_id: u32, payload: &[u8]) -> PduResult<Vec<DvcMessage>> {
        Ok(self.client.process(channel_id, payload).unwrap_or_else(|_| {
            lock(&self.state).events.push(MicrophoneEvent::Bad);
            Vec::new()
        }))
    }

    fn close(&mut self, channel_id: u32) {
        self.client.close(channel_id);
    }
}

impl DvcClientProcessor for MicrophoneChannel {}

/// The server opens the channel again for each program that listens.
impl DvcChannelListener for Microphone {
    fn channel_name(&self) -> &str {
        CHANNEL_NAME
    }

    fn create(&mut self, _channel_id: DynamicChannelId) -> Option<Box<dyn DvcClientProcessor>> {
        Some(Box::new(self.channel()))
    }
}

#[cfg(test)]
#[path = "microphone_tests.rs"]
mod tests;
