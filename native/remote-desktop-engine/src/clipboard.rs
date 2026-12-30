//! CLIPRDR backend. Callbacks fire while a PDU is processed, when the
//! channel is borrowed, so they only queue what happened; the client acts
//! on the queue afterwards.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use ironrdp::cliprdr::backend::CliprdrBackend;
use ironrdp::cliprdr::pdu::{
    ClipboardFormat, ClipboardFormatId, ClipboardFormatName, ClipboardGeneralCapabilityFlags, FileContentsRequest,
    FileContentsResponse, FileDescriptor, FormatDataRequest, FormatDataResponse, LockDataId,
};
use ironrdp_core::impl_as_any;

/// What the server has on its clipboard, of the kinds this client reads.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct RemoteFormats {
    pub text: bool,
    pub dib: bool,
    pub dibv5: bool,
    pub files: Option<ClipboardFormatId>,
}

/// What a paste request asked for. Answers come back in order.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Asked {
    Text,
    Dib,
    DibV5,
    Files,
}

#[derive(Debug)]
pub enum ClipEvent {
    Ready,
    FormatListRequested,
    RemoteCopy(RemoteFormats),
    /// The server wants what we offered, in this format.
    DataRequested(ClipboardFormatId),
    /// Text the server sent.
    Text(String),
    /// A picture the server sent, still a DIB or DIBV5.
    Picture(Vec<u8>, bool),
    /// The files the server has, and the lock that keeps them readable.
    Files(Vec<FileDescriptor>, Option<u32>),
    /// Part of a remote file. None when it could not be read.
    FileData(u32, Option<Vec<u8>>),
    /// The server wants part of a file we offered.
    FileRequested(FileContentsRequest),
    Locked(u32),
    Unlocked(u32),
}

#[derive(Debug, Default)]
pub struct ClipState {
    pub events: Vec<ClipEvent>,
    pub asked: VecDeque<Asked>,
}

pub type SharedClip = Arc<Mutex<ClipState>>;

#[derive(Debug)]
pub struct ClipboardBackend {
    state: SharedClip,
}

impl ClipboardBackend {
    pub fn new(state: SharedClip) -> Self {
        Self { state }
    }

    fn push(&self, event: ClipEvent) {
        if let Ok(mut state) = self.state.lock() {
            state.events.push(event);
        }
    }

    fn answered(&self) -> Option<Asked> {
        self.state.lock().ok().and_then(|mut state| state.asked.pop_front())
    }
}

/// The formats a picture is offered in. Windows makes the others from these.
pub fn picture_formats() -> Vec<ClipboardFormat> {
    vec![
        ClipboardFormat::new(ClipboardFormatId::CF_DIB),
        ClipboardFormat::new(ClipboardFormatId::CF_DIBV5),
    ]
}

/// A PNG as the bitmap Windows asked for.
pub fn png_to_bitmap(png: &[u8], format: ClipboardFormatId) -> Option<Vec<u8>> {
    if format == ClipboardFormatId::CF_DIBV5 {
        ironrdp_cliprdr_format::bitmap::png_to_cf_dibv5(png).ok()
    } else if format == ClipboardFormatId::CF_DIB {
        ironrdp_cliprdr_format::bitmap::png_to_cf_dib(png).ok()
    } else {
        None
    }
}

/// A bitmap from Windows as PNG.
pub fn bitmap_to_png(data: &[u8], v5: bool) -> Option<Vec<u8>> {
    if v5 {
        ironrdp_cliprdr_format::bitmap::dibv5_to_png(data).ok()
    } else {
        ironrdp_cliprdr_format::bitmap::dib_to_png(data).ok()
    }
}

impl_as_any!(ClipboardBackend);

impl CliprdrBackend for ClipboardBackend {
    fn temporary_directory(&self) -> &str {
        "."
    }

    fn client_capabilities(&self) -> ClipboardGeneralCapabilityFlags {
        ClipboardGeneralCapabilityFlags::USE_LONG_FORMAT_NAMES
            | ClipboardGeneralCapabilityFlags::STREAM_FILECLIP_ENABLED
            | ClipboardGeneralCapabilityFlags::FILECLIP_NO_FILE_PATHS
            | ClipboardGeneralCapabilityFlags::CAN_LOCK_CLIPDATA
            | ClipboardGeneralCapabilityFlags::HUGE_FILE_SUPPORT_ENABLED
    }

    fn on_ready(&mut self) {
        self.push(ClipEvent::Ready);
    }

    fn on_request_format_list(&mut self) {
        self.push(ClipEvent::FormatListRequested);
    }

    fn on_process_negotiated_capabilities(&mut self, _capabilities: ClipboardGeneralCapabilityFlags) {}

    fn on_remote_copy(&mut self, available_formats: &[ClipboardFormat]) {
        let has = |id: ClipboardFormatId| available_formats.iter().any(|f| f.id == id);
        let files = available_formats
            .iter()
            .find(|f| {
                f.name
                    .as_ref()
                    .is_some_and(|n| n.value() == ClipboardFormatName::FILE_LIST.value())
            })
            .map(|f| f.id);
        self.push(ClipEvent::RemoteCopy(RemoteFormats {
            text: has(ClipboardFormatId::CF_UNICODETEXT),
            dib: has(ClipboardFormatId::CF_DIB),
            dibv5: has(ClipboardFormatId::CF_DIBV5),
            files,
        }));
    }

    fn on_format_data_request(&mut self, request: FormatDataRequest) {
        self.push(ClipEvent::DataRequested(request.format));
    }

    fn on_format_data_response(&mut self, response: FormatDataResponse<'_>) {
        let asked = self.answered();
        if response.is_error() {
            return;
        }
        match asked {
            Some(Asked::Text) => {
                if let Ok(text) = response.to_unicode_string() {
                    self.push(ClipEvent::Text(text));
                }
            }
            Some(Asked::Dib) => self.push(ClipEvent::Picture(response.data().to_vec(), false)),
            Some(Asked::DibV5) => self.push(ClipEvent::Picture(response.data().to_vec(), true)),
            Some(Asked::Files) | None => {}
        }
    }

    fn on_remote_file_list(&mut self, files: &[FileDescriptor], clip_data_id: Option<u32>) {
        self.answered();
        self.push(ClipEvent::Files(files.to_vec(), clip_data_id));
    }

    fn on_file_contents_request(&mut self, request: FileContentsRequest) {
        self.push(ClipEvent::FileRequested(request));
    }

    fn on_file_contents_response(&mut self, response: FileContentsResponse<'_>) {
        let data = (!response.is_error()).then(|| response.data().to_vec());
        self.push(ClipEvent::FileData(response.stream_id(), data));
    }

    fn on_lock(&mut self, data_id: LockDataId) {
        self.push(ClipEvent::Locked(data_id.0));
    }

    fn on_unlock(&mut self, data_id: LockDataId) {
        self.push(ClipEvent::Unlocked(data_id.0));
    }

    // The default reads std::time::Instant, which panics in WASM.
    #[cfg(target_arch = "wasm32")]
    fn now_ms(&self) -> u64 {
        js_sys::Date::now() as u64
    }
}

#[cfg(test)]
#[path = "clipboard_tests.rs"]
mod tests;
