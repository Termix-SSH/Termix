//! RDPDR backend for drive and printer redirection. The protocol side is a
//! port of IronRDP's rdpdr-native nix backend; every filesystem operation is
//! a synchronous call into JS (`fs_*` on the host object), which keeps all
//! paths inside the user's drive folder. Print jobs go to JS part by
//! part, since one can be larger than the memory here.

use std::collections::{HashMap, HashSet, VecDeque};

use ironrdp::pdu::PduResult;
use ironrdp::rdpdr::backend::RdpdrBackend;
use ironrdp::rdpdr::pdu::efs::*;
use ironrdp::rdpdr::pdu::esc::{ScardCall, ScardIoCtlCode};
use ironrdp::pdu::gcc::ChannelName;
use ironrdp::rdpdr::pdu::RdpdrPdu;
use ironrdp::rdpdr::Rdpdr;
use ironrdp_core::impl_as_any;
use ironrdp_svc::{CompressionCondition, SvcClientProcessor, SvcMessage, SvcProcessor};
use js_sys::{Array, Function, Object, Reflect, Uint8Array};
use wasm_bindgen::{JsCast, JsValue};

/// Print jobs open at once. Windows sends one after the other.
const MAX_PRINT_JOBS: usize = 16;

#[derive(Debug)]
pub struct DriveHost {
    host: Object,
}

impl DriveHost {
    pub fn new(host: Object) -> Self {
        Self { host }
    }

    fn call(&self, name: &str, args: &[JsValue]) -> JsValue {
        let Some(f) = Reflect::get(&self.host, &name.into())
            .ok()
            .and_then(|f| f.dyn_into::<Function>().ok())
        else {
            return JsValue::UNDEFINED;
        };
        let list = Array::new();
        for arg in args {
            list.push(arg);
        }
        f.apply(&JsValue::NULL, &list).unwrap_or(JsValue::UNDEFINED)
    }
}

// JsValue is not Send, but WASM here is single threaded.
unsafe impl Send for DriveHost {}

/// File details as JS reports them, with times in ms since the epoch.
#[derive(Debug)]
struct Info {
    name: String,
    size: i64,
    dir: bool,
    readonly: bool,
    ctime: f64,
    atime: f64,
    mtime: f64,
}

fn num(o: &JsValue, key: &str) -> f64 {
    Reflect::get(o, &key.into()).ok().and_then(|v| v.as_f64()).unwrap_or(0.0)
}

fn flag(o: &JsValue, key: &str) -> bool {
    Reflect::get(o, &key.into()).ok().and_then(|v| v.as_bool()).unwrap_or(false)
}

fn info_from(o: &JsValue) -> Option<Info> {
    if !o.is_object() {
        return None;
    }
    Some(Info {
        name: Reflect::get(o, &"name".into())
            .ok()
            .and_then(|v| v.as_string())
            .unwrap_or_default(),
        size: num(o, "size") as i64,
        dir: flag(o, "dir"),
        readonly: flag(o, "readonly"),
        ctime: num(o, "ctime"),
        atime: num(o, "atime"),
        mtime: num(o, "mtime"),
    })
}

/// An NTSTATUS JS returned as a number; anything else is a failure.
fn status_from(value: &JsValue) -> NtStatus {
    NtStatus::from(value.as_f64().map(|n| n as u32).unwrap_or(0xC000_0001))
}

fn result_status(result: &JsValue) -> JsValue {
    Reflect::get(result, &"status".into()).unwrap_or(JsValue::UNDEFINED)
}

/// ms since the Unix epoch to a Windows FILETIME.
fn filetime(ms: f64) -> i64 {
    (ms as i64).saturating_mul(10_000).saturating_add(116_444_736_000_000_000)
}

fn attributes(info: &Info) -> FileAttributes {
    let mut attrs = if info.dir {
        FileAttributes::FILE_ATTRIBUTE_DIRECTORY
    } else {
        FileAttributes::FILE_ATTRIBUTE_ARCHIVE
    };
    if info.name.len() > 1 && info.name.starts_with('.') && !info.name.starts_with("..") {
        attrs |= FileAttributes::FILE_ATTRIBUTE_HIDDEN;
    }
    if info.readonly {
        attrs |= FileAttributes::FILE_ATTRIBUTE_READONLY;
    }
    attrs
}

#[derive(Debug)]
pub struct DriveBackend {
    host: DriveHost,
    listings: HashMap<u32, VecDeque<Info>>,
    jobs: HashSet<u32>,
    next_job: u32,
}

impl DriveBackend {
    pub fn new(host: DriveHost) -> Self {
        Self {
            host,
            listings: HashMap::new(),
            jobs: HashSet::new(),
            next_job: 1,
        }
    }
}

impl_as_any!(DriveBackend);

/// The RDPDR channel. IronRDP announces a drive's name as UTF-16, but Windows
/// reads 8 bit text there and shows only the first letter.
#[derive(Debug)]
pub struct DeviceChannel(pub Rdpdr);

impl_as_any!(DeviceChannel);

impl SvcClientProcessor for DeviceChannel {}

impl SvcProcessor for DeviceChannel {
    fn channel_name(&self) -> ChannelName {
        self.0.channel_name()
    }

    fn compression_condition(&self) -> CompressionCondition {
        self.0.compression_condition()
    }

    fn process(&mut self, payload: &[u8]) -> PduResult<Vec<SvcMessage>> {
        let messages = self.0.process(payload)?;
        Ok(messages
            .into_iter()
            .map(|message| {
                let renamed = message.encode_unframed_pdu().ok().and_then(|pdu| plain_drive_names(&pdu));
                renamed.map_or(message, SvcMessage::from)
            })
            .collect())
    }
}

/// A device list announce with its drive names as 8 bit text. None for any
/// other message.
fn plain_drive_names(pdu: &[u8]) -> Option<Vec<u8>> {
    const DEVICE_LIST_ANNOUNCE: &[u8] = b"rDAD";
    const FILESYSTEM: [u8; 4] = [8, 0, 0, 0];
    let mut rest = pdu.strip_prefix(DEVICE_LIST_ANNOUNCE)?;
    let mut out = DEVICE_LIST_ANNOUNCE.to_vec();
    let (count, devices) = rest.split_at_checked(4)?;
    out.extend(count);
    rest = devices;
    while !rest.is_empty() {
        // Type, id and DOS name, then the length of the data.
        let (head, after) = rest.split_at_checked(16)?;
        let (len, after) = after.split_first_chunk::<4>()?;
        let (data, after) = after.split_at_checked(u32::from_le_bytes(*len) as usize)?;
        let mut data = data.to_vec();
        if head.starts_with(&FILESYSTEM) {
            let units: Vec<u16> = data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            // Windows refuses a drive with one of these in its name.
            data = String::from_utf16_lossy(&units).replace(['<', '>', '"', '/', '\\', '|', ':'], "_").into_bytes();
        }
        out.extend(head);
        out.extend((data.len() as u32).to_le_bytes());
        out.extend(data);
        rest = after;
    }
    Some(out)
}

fn msg(pdu: RdpdrPdu) -> PduResult<Vec<SvcMessage>> {
    Ok(vec![SvcMessage::from(pdu)])
}

impl RdpdrBackend for DriveBackend {
    fn reset(&mut self) -> PduResult<()> {
        self.listings.clear();
        for id in std::mem::take(&mut self.jobs) {
            self.host.call("print_close", &[id.into(), false.into()]);
        }
        self.host.call("fs_reset", &[]);
        Ok(())
    }

    fn handle_server_device_announce_response(&mut self, _pdu: ServerDeviceAnnounceResponse) -> PduResult<()> {
        Ok(())
    }

    fn handle_scard_call(
        &mut self,
        _req: DeviceControlRequest<ScardIoCtlCode>,
        _call: ScardCall,
    ) -> PduResult<Vec<SvcMessage>> {
        Ok(Vec::new())
    }

    fn handle_printer_io_request(&mut self, req: PrinterIoRequest) -> PduResult<Vec<SvcMessage>> {
        match req {
            PrinterIoRequest::Create(create) => {
                let id = self.next_job;
                let room = self.jobs.len() < MAX_PRINT_JOBS;
                if room {
                    self.next_job = self.next_job.wrapping_add(1).max(1);
                    self.jobs.insert(id);
                }
                msg(RdpdrPdu::DeviceCreateResponse(DeviceCreateResponse {
                    device_io_reply: DeviceIoResponse::new(
                        create.device_io_request,
                        if room { NtStatus::SUCCESS } else { NtStatus::UNSUCCESSFUL },
                    ),
                    file_id: if room { id } else { 0 },
                    information: Information::FILE_OPENED,
                }))
            }
            PrinterIoRequest::Write(write) => {
                let id = write.device_io_request.file_id;
                let status = if !self.jobs.contains(&id) {
                    NtStatus::INVALID_HANDLE
                } else {
                    let data = Uint8Array::from(write.write_data.as_slice());
                    let kept = self.host.call("print_write", &[id.into(), data.into()]);
                    if kept.as_bool() == Some(true) {
                        NtStatus::SUCCESS
                    } else {
                        self.jobs.remove(&id);
                        NtStatus::UNSUCCESSFUL
                    }
                };
                msg(RdpdrPdu::DeviceWriteResponse(DeviceWriteResponse {
                    device_io_reply: DeviceIoResponse::new(write.device_io_request, status),
                    length: if status == NtStatus::SUCCESS {
                        u32::try_from(write.write_data.len()).unwrap_or(0)
                    } else {
                        0
                    },
                }))
            }
            PrinterIoRequest::Close(close) => {
                self.end_job(close.device_io_request.file_id, true);
                // Also for a job that was dropped, so the server is done with it.
                msg(RdpdrPdu::DeviceCloseResponse(DeviceCloseResponse {
                    device_io_response: DeviceIoResponse::new(close.device_io_request, NtStatus::SUCCESS),
                }))
            }
        }
    }

    fn reject_printer_write(&mut self, req: DeviceIoRequest) -> PduResult<Vec<SvcMessage>> {
        self.end_job(req.file_id, false);
        msg(RdpdrPdu::DeviceWriteResponse(DeviceWriteResponse {
            device_io_reply: DeviceIoResponse::new(req, NtStatus::NOT_SUPPORTED),
            length: 0,
        }))
    }

    fn handle_drive_io_request(&mut self, req: ServerDriveIoRequest) -> PduResult<Vec<SvcMessage>> {
        match req {
            ServerDriveIoRequest::ServerCreateDriveRequest(r) => self.create(r),
            ServerDriveIoRequest::DeviceReadRequest(r) => self.read(r),
            ServerDriveIoRequest::DeviceWriteRequest(r) => self.write(r),
            ServerDriveIoRequest::DeviceCloseRequest(r) => {
                let id = r.device_io_request.file_id;
                self.listings.remove(&id);
                self.host.call("fs_close", &[id.into()]);
                msg(RdpdrPdu::DeviceCloseResponse(DeviceCloseResponse {
                    device_io_response: DeviceIoResponse::new(r.device_io_request, NtStatus::SUCCESS),
                }))
            }
            ServerDriveIoRequest::DeviceFlushBuffersRequest(r) => {
                msg(RdpdrPdu::DeviceFlushBuffersResponse(DeviceFlushBuffersResponse {
                    device_io_response: DeviceIoResponse::new(r.device_io_request, NtStatus::SUCCESS),
                }))
            }
            ServerDriveIoRequest::ServerDriveQueryDirectoryRequest(r) => self.query_directory(r),
            ServerDriveIoRequest::ServerDriveQueryInformationRequest(r) => self.query_information(r),
            ServerDriveIoRequest::ServerDriveQueryVolumeInformationRequest(r) => self.query_volume(r),
            ServerDriveIoRequest::ServerDriveSetInformationRequest(r) => self.set_information(r),
            ServerDriveIoRequest::DeviceControlRequest(r) => {
                msg(RdpdrPdu::DeviceControlResponse(DeviceControlResponse {
                    device_io_reply: DeviceIoResponse::new(r.header, NtStatus::SUCCESS),
                    output_buffer: None,
                }))
            }
            ServerDriveIoRequest::ServerDriveQuerySecurityRequest(r) => {
                msg(RdpdrPdu::ClientDriveQuerySecurityResponse(ClientDriveQuerySecurityResponse {
                    device_io_response: DeviceIoResponse::new(r.device_io_request, NtStatus::NOT_SUPPORTED),
                    security_descriptor: None,
                }))
            }
            ServerDriveIoRequest::ServerDriveSetSecurityRequest(r) => {
                let response = ClientDriveSetSecurityResponse::new(&r, NtStatus::NOT_SUPPORTED)
                    .map_err(|e| ironrdp::pdu::encode_err!(e))?;
                msg(RdpdrPdu::ClientDriveSetSecurityResponse(response))
            }
            // Change notifications stay pending, like the nix backend; locks too.
            ServerDriveIoRequest::ServerDriveNotifyChangeDirectoryRequest(_) => Ok(Vec::new()),
            ServerDriveIoRequest::ServerDriveLockControlRequest(_) => Ok(Vec::new()),
        }
    }
}

impl DriveBackend {
    /// Hands a finished job over, or drops one that can't be whole.
    fn end_job(&mut self, id: u32, whole: bool) {
        if self.jobs.remove(&id) {
            self.host.call("print_close", &[id.into(), whole.into()]);
        }
    }

    fn create(&mut self, r: DeviceCreateRequest) -> PduResult<Vec<SvcMessage>> {
        let result = self.host.call(
            "fs_create",
            &[
                r.path.clone().into(),
                u32::from(r.create_disposition).into(),
                r.create_options.bits().into(),
                r.desired_access.bits().into(),
            ],
        );
        let status = status_from(&result_status(&result));
        let opened = status == NtStatus::SUCCESS;
        let information = if !opened {
            Information::empty()
        } else {
            match num(&result, "information") as u32 {
                0 => Information::FILE_SUPERSEDED,
                1 => Information::FILE_OPENED,
                3 => Information::FILE_OVERWRITTEN,
                _ => Information::FILE_SUPERSEDED,
            }
        };
        msg(RdpdrPdu::DeviceCreateResponse(DeviceCreateResponse {
            device_io_reply: DeviceIoResponse::new(r.device_io_request, status),
            file_id: if opened { num(&result, "handle") as u32 } else { 0 },
            information,
        }))
    }

    fn read(&mut self, r: DeviceReadRequest) -> PduResult<Vec<SvcMessage>> {
        let id = r.device_io_request.file_id;
        let result = self.host.call("fs_read", &[id.into(), (r.offset as f64).into(), r.length.into()]);
        let (status, data) = if result.is_instance_of::<Uint8Array>() {
            (NtStatus::SUCCESS, Uint8Array::new(&result).to_vec())
        } else {
            (status_from(&result), Vec::new())
        };
        msg(RdpdrPdu::DeviceReadResponse(DeviceReadResponse {
            device_io_reply: DeviceIoResponse::new(r.device_io_request, status),
            read_data: data,
        }))
    }

    fn write(&mut self, r: DeviceWriteRequest) -> PduResult<Vec<SvcMessage>> {
        let id = r.device_io_request.file_id;
        let data = Uint8Array::from(r.write_data.as_slice());
        let written = self
            .host
            .call("fs_write", &[id.into(), (r.offset as f64).into(), data.into()])
            .as_f64()
            .unwrap_or(-1.0);
        let ok = written >= 0.0 && written as usize == r.write_data.len();
        msg(RdpdrPdu::DeviceWriteResponse(DeviceWriteResponse {
            device_io_reply: DeviceIoResponse::new(
                r.device_io_request,
                if ok { NtStatus::SUCCESS } else { NtStatus::UNSUCCESSFUL },
            ),
            length: if ok { u32::try_from(r.write_data.len()).unwrap_or(0) } else { 0 },
        }))
    }

    fn query_information(&mut self, r: ServerDriveQueryInformationRequest) -> PduResult<Vec<SvcMessage>> {
        let id = r.device_io_request.file_id;
        let reply = |status, buffer| {
            msg(RdpdrPdu::ClientDriveQueryInformationResponse(ClientDriveQueryInformationResponse {
                device_io_response: DeviceIoResponse::new(r.device_io_request.clone(), status),
                buffer,
            }))
        };
        let Some(info) = info_from(&self.host.call("fs_info", &[id.into()])) else {
            return reply(NtStatus::NO_SUCH_FILE, None);
        };
        let attrs = attributes(&info);
        let level = r.file_info_class_lvl;
        let buffer = if level == FileInformationClassLevel::FILE_BASIC_INFORMATION {
            FileInformationClass::Basic(FileBasicInformation {
                creation_time: filetime(info.ctime),
                last_access_time: filetime(info.atime),
                last_write_time: filetime(info.mtime),
                change_time: filetime(info.ctime),
                file_attributes: attrs,
            })
        } else if level == FileInformationClassLevel::FILE_STANDARD_INFORMATION {
            FileInformationClass::Standard(FileStandardInformation {
                allocation_size: info.size,
                end_of_file: info.size,
                number_of_links: 1,
                delete_pending: Boolean::False,
                directory: if info.dir { Boolean::True } else { Boolean::False },
            })
        } else if level == FileInformationClassLevel::FILE_ATTRIBUTE_TAG_INFORMATION {
            FileInformationClass::AttributeTag(FileAttributeTagInformation {
                file_attributes: attrs,
                reparse_tag: 0,
            })
        } else {
            return reply(NtStatus::NOT_SUPPORTED, None);
        };
        reply(NtStatus::SUCCESS, Some(buffer))
    }

    fn query_volume(&mut self, r: ServerDriveQueryVolumeInformationRequest) -> PduResult<Vec<SvcMessage>> {
        let volume = self.host.call("fs_volume", &[]);
        // Report 4 KiB allocation units of one byte sectors, like the nix backend's statvfs.
        let total = (num(&volume, "total") / 4096.0) as i64;
        let free = (num(&volume, "free") / 4096.0) as i64;
        let level = r.fs_info_class_lvl;
        let buffer = if level == FileSystemInformationClassLevel::FILE_FS_FULL_SIZE_INFORMATION {
            Some(FileSystemInformationClass::FileFsFullSizeInformation(FileFsFullSizeInformation {
                total_alloc_units: total,
                caller_available_alloc_units: free,
                actual_available_alloc_units: free,
                sectors_per_alloc_unit: 4096,
                bytes_per_sector: 1,
            }))
        } else if level == FileSystemInformationClassLevel::FILE_FS_SIZE_INFORMATION {
            Some(FileSystemInformationClass::FileFsSizeInformation(FileFsSizeInformation {
                total_alloc_units: total,
                available_alloc_units: free,
                sectors_per_alloc_unit: 4096,
                bytes_per_sector: 1,
            }))
        } else if level == FileSystemInformationClassLevel::FILE_FS_ATTRIBUTE_INFORMATION {
            Some(FileSystemInformationClass::FileFsAttributeInformation(FileFsAttributeInformation {
                file_system_attributes: FileSystemAttributes::FILE_CASE_SENSITIVE_SEARCH
                    | FileSystemAttributes::FILE_CASE_PRESERVED_NAMES
                    | FileSystemAttributes::FILE_UNICODE_ON_DISK,
                max_component_name_len: 260,
                file_system_name: "FAT32".to_owned(),
            }))
        } else if level == FileSystemInformationClassLevel::FILE_FS_VOLUME_INFORMATION {
            Some(FileSystemInformationClass::FileFsVolumeInformation(FileFsVolumeInformation {
                volume_creation_time: filetime(0.0),
                volume_serial_number: 0x5445_524d,
                supports_objects: Boolean::False,
                volume_label: "TERMIX".to_owned(),
            }))
        } else if level == FileSystemInformationClassLevel::FILE_FS_DEVICE_INFORMATION {
            Some(FileSystemInformationClass::FileFsDeviceInformation(FileFsDeviceInformation {
                // FILE_DEVICE_DISK
                device_type: 0x0000_0007,
                characteristics: Characteristics::empty(),
            }))
        } else {
            None
        };
        let status = if buffer.is_some() { NtStatus::SUCCESS } else { NtStatus::NOT_SUPPORTED };
        msg(RdpdrPdu::ClientDriveQueryVolumeInformationResponse(
            ClientDriveQueryVolumeInformationResponse {
                device_io_reply: DeviceIoResponse::new(r.device_io_request, status),
                buffer,
            },
        ))
    }

    fn set_information(&mut self, r: ServerDriveSetInformationRequest) -> PduResult<Vec<SvcMessage>> {
        let id = r.device_io_request.file_id;
        let status = match &r.set_buffer {
            FileInformationClass::Rename(info) => self.host.call(
                "fs_set",
                &[
                    id.into(),
                    "rename".into(),
                    info.file_name.clone().into(),
                    matches!(info.replace_if_exists, Boolean::True).into(),
                ],
            ),
            FileInformationClass::Disposition(info) => self.host.call(
                "fs_set",
                &[id.into(), "delete".into(), (info.delete_pending != 0).into()],
            ),
            FileInformationClass::EndOfFile(info) => self.host.call(
                "fs_set",
                &[id.into(), "truncate".into(), (info.end_of_file as f64).into()],
            ),
            FileInformationClass::Allocation(_) | FileInformationClass::Basic(_) => {
                JsValue::from_f64(0.0)
            }
            _ => JsValue::from_f64(f64::from(0xC000_00BB_u32)),
        };
        let status = status_from(&status);
        let response =
            ClientDriveSetInformationResponse::new(&r, status).map_err(|e| ironrdp::pdu::encode_err!(e))?;
        msg(RdpdrPdu::ClientDriveSetInformationResponse(response))
    }

    fn query_directory(&mut self, r: ServerDriveQueryDirectoryRequest) -> PduResult<Vec<SvcMessage>> {
        let id = r.device_io_request.file_id;
        let initial = r.initial_query > 0;
        if initial {
            let list = self.host.call("fs_list", &[id.into(), r.path.clone().into()]);
            if !Array::is_array(&list) {
                self.listings.remove(&id);
                return msg(RdpdrPdu::ClientDriveQueryDirectoryResponse(ClientDriveQueryDirectoryResponse {
                    device_io_reply: DeviceIoResponse::new(r.device_io_request, NtStatus::NO_SUCH_FILE),
                    buffer: None,
                }));
            }
            self.listings.insert(id, Array::from(&list).iter().filter_map(|v| info_from(&v)).collect());
        }
        let next = self.listings.get_mut(&id).and_then(|q| q.pop_front());
        let Some(info) = next else {
            let status = if initial { NtStatus::NO_SUCH_FILE } else { NtStatus::NO_MORE_FILES };
            return msg(RdpdrPdu::ClientDriveQueryDirectoryResponse(ClientDriveQueryDirectoryResponse {
                device_io_reply: DeviceIoResponse::new(r.device_io_request, status),
                buffer: None,
            }));
        };
        let attrs = attributes(&info);
        let (c, a, w) = (filetime(info.ctime), filetime(info.atime), filetime(info.mtime));
        let level = r.file_info_class_lvl;
        let buffer = if level == FileInformationClassLevel::FILE_BOTH_DIRECTORY_INFORMATION {
            Some(FileInformationClass::BothDirectory(FileBothDirectoryInformation::new(
                c, a, w, c, info.size, attrs, info.name,
            )))
        } else if level == FileInformationClassLevel::FILE_FULL_DIRECTORY_INFORMATION {
            Some(FileInformationClass::FullDirectory(FileFullDirectoryInformation::new(
                c, a, w, c, info.size, attrs, info.name,
            )))
        } else if level == FileInformationClassLevel::FILE_DIRECTORY_INFORMATION {
            Some(FileInformationClass::Directory(FileDirectoryInformation::new(
                c, a, w, c, info.size, attrs, info.name,
            )))
        } else if level == FileInformationClassLevel::FILE_NAMES_INFORMATION {
            Some(FileInformationClass::Names(FileNamesInformation::new(info.name)))
        } else {
            None
        };
        let status = if buffer.is_some() { NtStatus::SUCCESS } else { NtStatus::NOT_SUPPORTED };
        msg(RdpdrPdu::ClientDriveQueryDirectoryResponse(ClientDriveQueryDirectoryResponse {
            device_io_reply: DeviceIoResponse::new(r.device_io_request, status),
            buffer,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ironrdp::rdpdr::NoopRdpdrBackend;

    #[test]
    fn announces_the_drive_name_as_windows_reads_it() {
        let mut channel = DeviceChannel(
            Rdpdr::new(Box::new(NoopRdpdrBackend), "desk".into())
                .with_drives(Some(vec![(1, "Shared é/Drive".into())]))
                .with_printer_driver(2, "Printer".into(), "Driver".into()),
        );
        let mut capabilities = vec![0x72, 0x44, 0x50, 0x53, 3, 0, 0, 0, 1, 0, 44, 0, 2, 0, 0, 0];
        capabilities.extend([2, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0x0c, 0, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0]);
        capabilities.extend([0; 12]);
        capabilities.extend([2, 0, 8, 0, 1, 0, 0, 0, 4, 0, 8, 0, 2, 0, 0, 0]);
        let mut sent = Vec::new();
        for message in [
            &[0x72, 0x44, 0x6e, 0x49, 1, 0, 0x0c, 0, 1, 0, 0, 0][..],
            &capabilities,
            &[0x72, 0x44, 0x43, 0x43, 1, 0, 0x0c, 0, 1, 0, 0, 0],
            &[0x72, 0x44, 0x4c, 0x55],
        ] {
            sent.extend(channel.process(message).unwrap());
        }
        let announce = sent.last().unwrap().encode_unframed_pdu().unwrap();
        assert!(announce.starts_with(b"rDAD\x02\0\0\0\x08\0\0\0\x01\0\0\0Shared \0\x10\0\0\0"));
        assert_eq!(&announce[28..44], "Shared é_Drive\0".as_bytes());
        let printer: Vec<u8> = "Printer\0".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert!(announce.ends_with(&printer));
    }
}
