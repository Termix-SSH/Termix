use super::*;
use ironrdp::rdpdr::NoopRdpdrBackend;
use ironrdp_core::{decode, encode_vec};
use ironrdp_dvc::DvcProcessor;
use ironrdp_egfx::pdu::*;
use ironrdp_graphics::rdp6::{BitmapStreamEncoder, RgbChannels};
use ironrdp_pdu::{Action, geometry::ExclusiveRectangle, mcs::SendDataIndication, x224::X224};
use ironrdp_svc::{StaticChannelSet, SvcProcessor};

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn graphics_does_not_depend_on_display_control() {
    for enabled in [false, true] {
        let channels = dynamic_channels(enabled, None, None);
        assert!(channels.has_registered_dvc::<BrowserGraphics>());
        assert_eq!(
            channels.has_registered_dvc::<DisplayControlClient>(),
            enabled
        );
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn advertises_only_decodable_non_avc_capabilities() {
    let mut gfx = BrowserGraphics::new(None);
    let messages = gfx.start(1).unwrap();
    let encoded = encode_vec(messages[0].as_ref()).unwrap();
    let advertised: GfxPdu = decode(&encoded).unwrap();
    assert_eq!(
        advertised,
        GfxPdu::CapabilitiesAdvertise(CapabilitiesAdvertisePdu::from_typed(&[CapabilitySet::V8 {
            flags: CapabilitiesV8Flags::SMALL_CACHE
        },]))
    );
}

// Exercise the same X224 -> static channel -> DVC -> codec -> compositor ->
// DecodedImage path that the WASM RDP client uses, with actual encoded frames.
fn server_frame(payload: &[u8]) -> Vec<u8> {
    let mut channel_data = (payload.len() as u32).to_le_bytes().to_vec();
    channel_data.extend_from_slice(&3u32.to_le_bytes()); // FIRST | LAST
    channel_data.extend_from_slice(payload);
    encode_vec(&X224(SendDataIndication {
        initiator_id: 1002,
        channel_id: 1004,
        user_data: channel_data.into(),
    }))
    .unwrap()
}

fn test_stage(channels: StaticChannelSet) -> ActiveStage {
    ActiveStageBuilder {
        static_channels: channels,
        user_channel_id: 1002,
        io_channel_id: 1003,
        message_channel_id: None,
        share_id: 1,
        compression_type: None,
        enable_server_pointer: false,
        pointer_software_rendering: false,
    }
    .build()
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn planar_graphics_reaches_session_framebuffer_and_acknowledges_frame() {
    let mut channels = StaticChannelSet::new();
    channels.insert(dynamic_channels(false, None, None));
    channels.attach_channel_id(std::any::TypeId::of::<DrdynvcClient>(), 1004);
    let mut stage = test_stage(channels);
    let mut image = DecodedImage::new(super::PixelFormat::RgbA32, 4, 2);
    // DYNVC_CREATE_REQ, one-byte channel id 1, null-terminated channel name.
    let mut create = vec![0x10, 1];
    create.extend_from_slice(ironrdp_egfx::CHANNEL_NAME.as_bytes());
    create.push(0);
    let responses = stage
        .process(&mut image, Action::X224, &server_frame(&create))
        .unwrap();
    assert!(
        responses
            .iter()
            .any(|r| matches!(r, ActiveStageOutput::ResponseFrame(_)))
    );
    assert!(stage.get_dvc::<BrowserGraphics>().is_some());

    let rgb: Vec<u8> = (0..8u8).flat_map(|i| [i, 100 + i, 200 + i]).collect();
    let mut encoded = vec![0; 256];
    let size = BitmapStreamEncoder::new(4, 2)
        .encode_bitmap::<RgbChannels>(&rgb, &mut encoded, true)
        .unwrap();
    encoded.truncate(size);
    let pdus = [
        GfxPdu::CapabilitiesConfirm(CapabilitiesConfirmPdu::from_typed(&CapabilitySet::V8 {
            flags: CapabilitiesV8Flags::SMALL_CACHE,
        })),
        GfxPdu::ResetGraphics(ResetGraphicsPdu {
            width: 4,
            height: 2,
            monitors: vec![],
        }),
        GfxPdu::CreateSurface(CreateSurfacePdu {
            surface_id: 1,
            width: 4,
            height: 2,
            pixel_format: ironrdp_egfx::pdu::PixelFormat::XRgb,
        }),
        GfxPdu::MapSurfaceToOutput(MapSurfaceToOutputPdu {
            surface_id: 1,
            output_origin_x: 0,
            output_origin_y: 0,
        }),
        GfxPdu::StartFrame(StartFramePdu {
            timestamp: Timestamp {
                milliseconds: 0,
                seconds: 0,
                minutes: 0,
                hours: 0,
            },
            frame_id: 7,
        }),
        GfxPdu::WireToSurface1(WireToSurface1Pdu {
            surface_id: 1,
            codec_id: Codec1Type::Planar,
            pixel_format: ironrdp_egfx::pdu::PixelFormat::XRgb,
            destination_rectangle: ExclusiveRectangle {
                left: 0,
                top: 0,
                right: 4,
                bottom: 2,
            },
            bitmap_data: encoded,
        }),
        GfxPdu::EndFrame(EndFramePdu { frame_id: 7 }),
    ];
    // DYNVC_DATA + single uncompressed ZGFX segment carrying encoded GFX PDUs.
    let mut wire = vec![0x30, 1, 0xe0, 0x04];
    for pdu in pdus {
        wire.extend_from_slice(&encode_vec(&pdu).unwrap());
    }
    let outputs = stage
        .process(&mut image, Action::X224, &server_frame(&wire))
        .unwrap();
    assert!(
        outputs
            .iter()
            .any(|r| matches!(r, ActiveStageOutput::ResponseFrame(bytes) if !bytes.is_empty()))
    );
    let expected: Vec<u8> = rgb
        .chunks_exact(3)
        .flat_map(|p| [p[0], p[1], p[2], 255])
        .collect();
    let graphics = stage.get_dvc::<BrowserGraphics>().unwrap();
    assert_eq!(graphics.processor().canvas.data, expected);
    assert!(graphics.processor().events.iter().any(|e| matches!(e, GraphicsEvent::Dirty(_))));

    #[cfg(target_arch = "wasm32")]
    {
        // Exercise the actual WASM-facing RdpClient feed/event/framebuffer path.
        // The transport and authentication handshake is intentionally out of scope.
        let mut client = RdpClient::new(
            r#"{"host":"localhost","displayControl":false}"#,
            Object::new(),
        )
        .unwrap();
        let mut connector = client.build_connector();
        assert!(connector.config.support_dyn_vc_gfx_protocol);
        connector
            .static_channels
            .attach_channel_id(std::any::TypeId::of::<DrdynvcClient>(), 1004);
        client.phase = Phase::Active(Box::new(Session {
            stage: test_stage(connector.static_channels),
            image: DecodedImage::new(super::PixelFormat::RgbA32, 2, 2),
            factory: ironrdp::connector::connection_activation::ConnectionActivationFactory::new(
                connector.config,
                1003,
                1002,
            ),
            reactivation: None,
            copies: clipboard::CopyLimit::new(None),
        }));
        client.feed(&server_frame(&create));
        client.take_events();
        client.feed(&server_frame(&wire));
        let events = client.take_events();
        let kinds: Vec<String> = events
            .iter()
            .map(|e| Reflect::get(&e, &"k".into()).unwrap().as_string().unwrap())
            .collect();
        assert!(!kinds.iter().any(|k| k == "error"));
        let resize = kinds.iter().position(|k| k == "resize").unwrap();
        let dirty = kinds.iter().position(|k| k == "dirty").unwrap();
        assert!(resize < dirty);
        assert_eq!((client.width(), client.height()), (4, 2));
        let Phase::Active(session) = &client.phase else {
            panic!("session closed")
        };
        assert_eq!(session.picture().0, expected);
        assert_eq!(&client.encode_png(0, 0, 4, 2)[1..4], b"PNG");
    }
}

// xrdp creates the graphics channel again after a resize reactivation.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn graphics_channel_can_be_created_again_after_rearming() {
    let mut channels = StaticChannelSet::new();
    channels.insert(dynamic_channels(false, None, None));
    channels.attach_channel_id(std::any::TypeId::of::<DrdynvcClient>(), 1004);
    let mut stage = test_stage(channels);
    let mut image = DecodedImage::new(super::PixelFormat::RgbA32, 4, 2);
    let mut create = vec![0x10, 1];
    create.extend_from_slice(ironrdp_egfx::CHANNEL_NAME.as_bytes());
    create.push(0);

    stage
        .process(&mut image, Action::X224, &server_frame(&create))
        .unwrap();
    let drdynvc = stage.get_svc_processor_mut::<DrdynvcClient>().unwrap();
    assert!(!drdynvc.has_registered_dvc::<BrowserGraphics>());

    arm_dynamic_channels(drdynvc, false, None, None);
    assert!(drdynvc.has_registered_dvc::<BrowserGraphics>());
    stage
        .process(&mut image, Action::X224, &server_frame(&create))
        .unwrap();
    let drdynvc = stage.get_svc_processor::<DrdynvcClient>().unwrap();
    assert!(!drdynvc.has_registered_dvc::<BrowserGraphics>());
    assert!(stage.get_dvc::<BrowserGraphics>().is_some());
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn microphone_channel_is_only_there_when_asked_for() {
    let create = [&[0x10, 5][..], b"AUDIO_INPUT\0"].concat();
    let answer = |microphone: Option<&Microphone>| {
        let mut channels = dynamic_channels(false, None, microphone);
        channels.process(&[0x50, 0, 1, 0]).unwrap();
        channels.process(&create).unwrap()[0].encode_unframed_pdu().unwrap()
    };
    assert_eq!(answer(Some(&Microphone::default())), [0x10, 5, 0, 0, 0, 0]);
    assert_ne!(answer(None)[2..], [0, 0, 0, 0]);
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn sound_brings_the_device_channel_windows_needs_for_it() {
    let offered = |config: Config| device_channel(&config, Box::new(NoopRdpdrBackend)).is_some();
    assert!(!offered(Config::default()));
    assert!(offered(Config { audio: true, ..Config::default() }));
    assert!(offered(Config { drive_name: Some("Shared".into()), ..Config::default() }));
}

// A Client Info PDU for user "ann" whose user data needs a two byte length.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn sound_on_the_server_sets_one_flag_and_nothing_else() {
    for padding in [0usize, 300] {
        let mut info = vec![0x40, 0, 0, 0, 0, 0, 0, 0];
        info.extend(0x0008_0133u32.to_le_bytes());
        info.extend(vec![0xaa; 20 + padding]);
        let encode = |user_data: &[u8]| {
            encode_vec(&X224(SendDataRequest {
                initiator_id: 1002,
                channel_id: 1003,
                user_data: user_data.into(),
            }))
            .unwrap()
        };
        let mut frame = encode(&info);
        play_on_server(&mut frame);
        info[8..12].copy_from_slice(&0x0008_2133u32.to_le_bytes());
        assert_eq!(frame, encode(&info));
    }
    let mut other = vec![1, 2, 3];
    play_on_server(&mut other);
    assert_eq!(other, [1, 2, 3]);
}
