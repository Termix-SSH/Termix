//! The clipboard half of the RDP client: text, pictures and files both ways.

use ironrdp::cliprdr::pdu::{
    ClipboardFileAttributes, ClipboardFormat, ClipboardFormatId, FileContentsFlags, FileContentsRequest,
    FileContentsResponse, FileDescriptor, OwnedFormatDataResponse,
};
use ironrdp::cliprdr::{CliprdrClient, CliprdrSvcMessages};
use ironrdp::pdu::PduResult;
use ironrdp_svc::SvcProcessor as _;

use super::*;
use crate::bitmap::to_png;
use crate::clipboard::{picture_formats, png_to_bitmap, Asked, ClipEvent, RemoteFormats};

/// Paste requests left unanswered before new ones wait for the server.
const MAX_ASKED: usize = 32;

/// The most the session may copy at once. A larger copy, like a huge picture,
/// would fill the session's memory before it is even here.
const MAX_COPY: u32 = 128 * 1024 * 1024;
/// A paste request answered with "failed".
const REFUSED: [u8; 8] = [5, 0, 2, 0, 0, 0, 0, 0];

/// What to do with one frame from the server.
#[derive(Debug, PartialEq)]
pub(super) enum Copy {
    Take,
    Drop,
    /// The last part of a copy that was dropped.
    Dropped,
}

/// Watches the parts of clipboard messages for a copy that is too large.
pub(super) struct CopyLimit {
    channel: Option<u16>,
    dropping: bool,
}

impl CopyLimit {
    pub(super) fn new(channel: Option<u16>) -> Self {
        Self { channel, dropping: false }
    }

    pub(super) fn check(&mut self, frame: &[u8]) -> Copy {
        let Ok(data) = ironrdp_pdu::mcs::decode_send_data_indication(frame) else {
            return Copy::Take;
        };
        let Some((header, _)) = data.user_data.split_first_chunk::<8>() else {
            return Copy::Take;
        };
        if Some(data.channel_id) != self.channel {
            return Copy::Take;
        }
        // The whole length in the first four bytes, then the first and last flags.
        let [a, b, c, d, flags, ..] = *header;
        if flags & 1 != 0 {
            self.dropping = u32::from_le_bytes([a, b, c, d]) > MAX_COPY;
        }
        if !self.dropping {
            Copy::Take
        } else if flags & 2 == 0 {
            Copy::Drop
        } else {
            self.dropping = false;
            Copy::Dropped
        }
    }
}

/// What this side has on its clipboard for the session.
#[derive(Default)]
pub(super) enum LocalClip {
    #[default]
    Nothing,
    Text(String),
    Picture(Vec<u8>),
    Files(Vec<FileDescriptor>),
}

#[derive(Deserialize)]
struct OfferedFile {
    /// Folders and name, split by slashes. Checked by the worker.
    path: String,
    size: u64,
    /// Milliseconds since 1970, 0 when not known.
    #[serde(default)]
    modified: f64,
    #[serde(default)]
    directory: bool,
}

/// Windows counts 100 ns steps since 1601.
fn filetime(unix_ms: f64) -> Option<u64> {
    (unix_ms.is_finite() && unix_ms > 0.0).then(|| (unix_ms as u64 + 11_644_473_600_000) * 10_000)
}

fn unix_ms(filetime: u64) -> f64 {
    (filetime / 10_000) as f64 - 11_644_473_600_000.0
}

fn descriptor(file: OfferedFile) -> FileDescriptor {
    let (folder, name) = match file.path.rsplit_once('/') {
        Some((folder, name)) => (Some(folder.replace('/', "\\")), name.to_owned()),
        None => (None, file.path),
    };
    let mut d = FileDescriptor::new(name).with_attributes(if file.directory {
        ClipboardFileAttributes::DIRECTORY
    } else {
        ClipboardFileAttributes::NORMAL
    });
    if !file.directory {
        d = d.with_file_size(file.size);
    }
    if let Some(time) = filetime(file.modified) {
        d = d.with_last_write_time(time);
    }
    if let Some(folder) = folder {
        d = d.with_relative_path(folder);
    }
    d
}

#[wasm_bindgen]
impl RdpClient {
    /// Text from the browser's clipboard, offered to the server.
    pub fn clipboard_set(&mut self, text: String) {
        self.local_clip = LocalClip::Text(text);
        self.offer_clipboard();
    }

    /// A PNG from the browser's clipboard, offered to the server.
    pub fn clipboard_set_picture(&mut self, png: Vec<u8>) {
        self.local_clip = LocalClip::Picture(png);
        self.offer_clipboard();
    }

    /// Files the browser can hand over: a JSON list of path, size, modified
    /// and directory. False when the server takes no files.
    pub fn clipboard_set_files(&mut self, files_json: &str) -> bool {
        let Ok(files) = serde_json::from_str::<Vec<OfferedFile>>(files_json) else {
            return false;
        };
        self.local_clip = LocalClip::Files(files.into_iter().map(descriptor).collect());
        self.offer_clipboard()
    }

    /// Which kinds to fetch when the server copies them. Text always is.
    pub fn clipboard_wants(&mut self, pictures: bool, files: bool) {
        self.wants_pictures = pictures;
        self.wants_files = files;
    }

    /// Asks for part of a remote file, answered by a "clipData" event with
    /// the same id. A length of 0 asks for the size, as 8 bytes.
    pub fn clipboard_read(&mut self, id: u32, index: i32, offset: f64, length: u32, lock: Option<u32>) {
        let size = length == 0;
        let request = FileContentsRequest {
            stream_id: id,
            index,
            flags: if size { FileContentsFlags::SIZE } else { FileContentsFlags::RANGE },
            position: if size { 0 } else { offset as u64 },
            requested_size: if size { 8 } else { length },
            data_id: lock,
        };
        let sent = self.cliprdr(|c| c.request_file_contents(request));
        if !sent {
            // The channel says so itself when it is there, this is for when it is not.
            let e = obj("clipData");
            set(&e, "id", id);
            self.events.push(e.into());
            if let Ok(mut state) = self.clip.lock() {
                state
                    .events
                    .retain(|event| !matches!(event, ClipEvent::FileData(other, None) if *other == id));
            }
        }
        self.drain_side_channels();
    }

    /// Answers a "clipRequest" event. No data means the file can't be read.
    pub fn clipboard_answer(&mut self, id: u32, data: Option<Vec<u8>>) {
        let response = match data {
            Some(data) => FileContentsResponse::new_data_response(id, data),
            None => FileContentsResponse::new_error(id),
        };
        self.cliprdr(|c| c.submit_file_contents(response));
    }
}

impl RdpClient {
    /// Whether the frame belongs to a copy that is too large to take.
    pub(super) fn drops_copy(&mut self, session: &mut Session, frame: &[u8]) -> bool {
        match session.copies.check(frame) {
            Copy::Take => return false,
            Copy::Drop => {}
            Copy::Dropped => {
                if let Some(cliprdr) = session.stage.get_svc_processor_mut::<CliprdrClient>() {
                    let _ = cliprdr.process(&REFUSED);
                }
                let e = obj("log");
                set(&e, "message", "a copy in the session is too large to fetch");
                self.events.push(e.into());
            }
        }
        true
    }

    /// Runs one clipboard call and sends what it answers with.
    fn cliprdr(
        &mut self,
        call: impl FnOnce(&mut CliprdrClient) -> PduResult<CliprdrSvcMessages<ironrdp::cliprdr::Client>>,
    ) -> bool {
        let Phase::Active(session) = &mut self.phase else {
            return false;
        };
        let Some(cliprdr) = session.stage.get_svc_processor_mut::<CliprdrClient>() else {
            return false;
        };
        let Ok(messages) = call(cliprdr) else {
            return false;
        };
        let Ok(frame) = session.stage.process_svc_processor_messages(messages) else {
            return false;
        };
        if !frame.is_empty() {
            self.events.push(send_event(frame));
        }
        true
    }

    fn offer_clipboard(&mut self) -> bool {
        let formats = match &self.local_clip {
            LocalClip::Nothing => Vec::new(),
            LocalClip::Text(_) => vec![ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT)],
            LocalClip::Picture(_) => picture_formats(),
            LocalClip::Files(files) => {
                let files = files.clone();
                return self.cliprdr(|c| c.initiate_file_copy(files));
            }
        };
        self.cliprdr(|c| c.initiate_copy(&formats))
    }

    fn ask(&mut self, format: ClipboardFormatId, asked: Asked) {
        let room = self.clip.lock().is_ok_and(|mut state| {
            let room = state.asked.len() < MAX_ASKED;
            if room {
                state.asked.push_back(asked);
            }
            room
        });
        if room && !self.cliprdr(|c| c.initiate_paste(format)) {
            if let Ok(mut state) = self.clip.lock() {
                state.asked.pop_back();
            }
        }
    }

    fn remote_copied(&mut self, has: RemoteFormats) {
        // The list that was shown is gone with the copy it came from.
        self.events.push(obj("clipGone").into());
        if has.text {
            self.ask(ClipboardFormatId::CF_UNICODETEXT, Asked::Text);
        }
        if let (Some(files), true) = (has.files, self.wants_files) {
            self.ask(files, Asked::Files);
        }
        // Office copies come with a picture of the text, which nobody means.
        if has.text || has.files.is_some() || !self.wants_pictures {
            return;
        }
        if has.dib {
            self.ask(ClipboardFormatId::CF_DIB, Asked::Picture);
        } else if has.dibv5 {
            self.ask(ClipboardFormatId::CF_DIBV5, Asked::Picture);
        }
    }

    fn answer_data(&mut self, format: ClipboardFormatId) {
        let response = match &self.local_clip {
            LocalClip::Text(text) if format == ClipboardFormatId::CF_UNICODETEXT => {
                OwnedFormatDataResponse::new_unicode_string(text)
            }
            LocalClip::Picture(png) => match png_to_bitmap(png, format) {
                Some(bitmap) => OwnedFormatDataResponse::new_data(bitmap),
                None => OwnedFormatDataResponse::new_error(),
            },
            _ => OwnedFormatDataResponse::new_error(),
        };
        self.cliprdr(|c| c.submit_format_data(response));
    }

    pub(super) fn drain_clipboard(&mut self) {
        let events = self
            .clip
            .lock()
            .map(|mut state| std::mem::take(&mut state.events))
            .unwrap_or_default();
        for event in events {
            let e = match event {
                ClipEvent::FormatListRequested => {
                    // Files can only be offered once the channel is ready.
                    if matches!(self.local_clip, LocalClip::Files(_)) {
                        self.cliprdr(|c| c.initiate_copy(&[]));
                    } else {
                        self.offer_clipboard();
                    }
                    continue;
                }
                ClipEvent::Ready => {
                    self.offer_clipboard();
                    continue;
                }
                ClipEvent::RemoteCopy(has) => {
                    self.remote_copied(has);
                    continue;
                }
                ClipEvent::DataRequested(format) => {
                    self.answer_data(format);
                    continue;
                }
                ClipEvent::Text(text) => {
                    let e = obj("clipboard");
                    set(&e, "text", text);
                    e
                }
                ClipEvent::Picture(data) => {
                    let Some(png) = to_png(&data) else {
                        let e = obj("log");
                        set(&e, "message", format!("could not read a copied picture of {} bytes", data.len()));
                        self.events.push(e.into());
                        continue;
                    };
                    let e = obj("clipPicture");
                    set(&e, "png", Uint8Array::from(png.as_slice()));
                    e
                }
                ClipEvent::Files(files, lock) => {
                    let list = Array::new();
                    for file in &files {
                        list.push(&remote_file(file));
                    }
                    let e = obj("clipFiles");
                    set(&e, "files", list);
                    if let Some(lock) = lock {
                        set(&e, "lock", lock);
                    }
                    e
                }
                ClipEvent::FileData(id, data) => {
                    let e = obj("clipData");
                    set(&e, "id", id);
                    if let Some(data) = data {
                        set(&e, "data", Uint8Array::from(data.as_slice()));
                    }
                    e
                }
                ClipEvent::FileRequested(r) => {
                    let e = obj("clipRequest");
                    set(&e, "id", r.stream_id);
                    set(&e, "index", r.index);
                    set(&e, "size", r.flags.contains(FileContentsFlags::SIZE));
                    set(&e, "offset", r.position as f64);
                    set(&e, "length", r.requested_size);
                    if let Some(lock) = r.data_id {
                        set(&e, "lock", lock);
                    }
                    e
                }
                ClipEvent::Locked(id) => {
                    let e = obj("clipLock");
                    set(&e, "id", id);
                    e
                }
                ClipEvent::Unlocked(id) => {
                    let e = obj("clipUnlock");
                    set(&e, "id", id);
                    e
                }
            };
            self.events.push(e.into());
        }
    }
}

fn remote_file(file: &FileDescriptor) -> Object {
    let o = Object::new();
    let path = match &file.relative_path {
        Some(folder) => format!("{}/{}", folder.replace('\\', "/"), file.name),
        None => file.name.clone(),
    };
    set(&o, "path", path);
    if let Some(size) = file.file_size {
        set(&o, "size", size as f64);
    }
    if let Some(time) = file.last_write_time {
        set(&o, "modified", unix_ms(time));
    }
    set(
        &o,
        "directory",
        file.attributes
            .is_some_and(|a| a.contains(ClipboardFileAttributes::DIRECTORY)),
    );
    o
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    fn offers_folders_the_way_windows_names_them() {
        let d = descriptor(OfferedFile {
            path: "photos/2026/a.png".to_owned(),
            size: 7,
            modified: 0.0,
            directory: false,
        });
        assert_eq!(d.name, "a.png");
        assert_eq!(d.relative_path.as_deref(), Some("photos\\2026"));
        assert_eq!(d.file_size, Some(7));
        assert_eq!(d.last_write_time, None);
    }

    #[test]
    fn a_copy_that_is_too_large_is_dropped_whole() {
        let frame = |channel_id, length: u32, flags: u32| {
            let mut user_data = [length.to_le_bytes(), flags.to_le_bytes()].concat();
            user_data.extend_from_slice(b"part");
            let data = ironrdp_pdu::mcs::SendDataIndication { initiator_id: 1002, channel_id, user_data: user_data.into() };
            ironrdp_core::encode_vec(&X224(data)).unwrap()
        };
        let mut limit = CopyLimit::new(Some(1005));
        let huge = MAX_COPY + 1;
        assert_eq!(limit.check(&frame(1005, huge, 1)), Copy::Drop);
        assert_eq!(limit.check(&frame(1005, huge, 0)), Copy::Drop);
        // Another channel goes on in between.
        assert_eq!(limit.check(&frame(1004, huge, 3)), Copy::Take);
        assert_eq!(limit.check(&frame(1005, huge, 2)), Copy::Dropped);
        assert_eq!(limit.check(&frame(1005, MAX_COPY, 1)), Copy::Take);
        assert_eq!(limit.check(&frame(1005, MAX_COPY, 2)), Copy::Take);
        assert_eq!(limit.check(&[3, 0, 0, 4]), Copy::Take);
        assert_eq!(CopyLimit::new(None).check(&frame(1005, huge, 3)), Copy::Take);
    }

    #[test]
    fn a_refused_copy_counts_as_an_answer() {
        use crate::clipboard::{ClipboardBackend, SharedClip};
        use ironrdp::cliprdr::pdu::*;
        let state = SharedClip::default();
        let mut channel = CliprdrClient::new(Box::new(ClipboardBackend::new(Arc::clone(&state))));
        let sent = |pdu: ClipboardPdu<'_>| ironrdp_core::encode_vec(&pdu).unwrap();
        let capabilities = Capabilities::new(ClipboardProtocolVersion::V2, ClipboardGeneralCapabilityFlags::all());
        for pdu in [
            ClipboardPdu::Capabilities(capabilities),
            ClipboardPdu::MonitorReady,
            ClipboardPdu::FormatListResponse(FormatListResponse::Ok),
        ] {
            channel.process(&sent(pdu)).unwrap();
        }
        state.lock().unwrap().asked.push_back(Asked::Picture);
        assert!(channel.initiate_paste(ClipboardFormatId::CF_DIB).is_ok());
        channel.process(&REFUSED).unwrap();
        assert!(state.lock().unwrap().asked.is_empty());
    }

    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    fn turns_times_around() {
        let time = 1_766_500_000_000.0;
        assert_eq!(unix_ms(filetime(time).unwrap()), time);
    }
}
