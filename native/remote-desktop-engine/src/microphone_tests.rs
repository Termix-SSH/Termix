use super::*;
use ironrdp_core::encode_vec;
use ironrdp_dvc::DrdynvcClient;
use ironrdp_svc::SvcProcessor;

/// PCM, two channels, 44100 Hz, 16 bit: the only format xrdp has.
const XRDP_FORMAT: [u8; 18] = [1, 0, 2, 0, 0x44, 0xac, 0, 0, 0x10, 0xb1, 2, 0, 4, 0, 16, 0, 0, 0];

fn formats(list: &[&[u8]]) -> Vec<u8> {
    let mut out = vec![2];
    out.extend((list.len() as u32).to_le_bytes());
    out.extend(0u32.to_le_bytes());
    out.extend(list.concat());
    out
}

fn open(frames: u32, format: &[u8]) -> Vec<u8> {
    [&[3][..], &frames.to_le_bytes(), &0u32.to_le_bytes(), format].concat()
}

fn bytes(messages: &[DvcMessage]) -> Vec<Vec<u8>> {
    messages.iter().map(|m| encode_vec(m.as_ref()).unwrap()).collect()
}

fn agreed(format: &[u8]) -> (Microphone, MicrophoneChannel) {
    let microphone = Microphone::default();
    let mut channel = microphone.channel();
    assert!(channel.start(5).unwrap().is_empty());
    let version = channel.process(5, &[1, 1, 0, 0, 0]).unwrap();
    assert_eq!(bytes(&version), [vec![1, 1, 0, 0, 0]]);
    channel.process(5, &formats(&[format])).unwrap();
    (microphone, channel)
}

#[test]
fn agrees_on_what_xrdp_offers_and_sends_whole_packets() {
    let microphone = Microphone::default();
    let mut channel = microphone.channel();
    channel.start(5).unwrap();
    channel.process(5, &[1, 1, 0, 0, 0]).unwrap();
    let answer = bytes(&channel.process(5, &formats(&[&XRDP_FORMAT])).unwrap());
    assert_eq!(answer[0], [5]);
    assert_eq!(answer[1][..5], [2, 1, 0, 0, 0]);
    assert_eq!(answer[1][9..], XRDP_FORMAT);
    assert!(microphone.take_events().is_empty());

    // Nothing leaves before the server opens the microphone.
    assert!(microphone.push(&[1; 64]).is_empty());

    let answer = bytes(&channel.process(5, &open(4, &XRDP_FORMAT)).unwrap());
    assert_eq!(answer, [vec![7, 0, 0, 0, 0], vec![4, 0, 0, 0, 0]]);
    assert_eq!(microphone.take_events(), [MicrophoneEvent::Open { rate: 44100, channels: 2 }]);

    // Four frames of stereo are 16 bytes, each with an incoming mark first.
    assert!(microphone.push(&[7; 15]).is_empty());
    assert_eq!(microphone.push(&[7; 18]).len(), 4);
    assert_eq!(microphone.push(&[7; 14]).len(), 0);
    assert_eq!(microphone.push(&[7; 1]).len(), 2);
}

#[test]
fn stops_when_the_server_closes_the_channel() {
    let (microphone, mut channel) = agreed(&XRDP_FORMAT);
    channel.process(5, &open(4, &XRDP_FORMAT)).unwrap();
    microphone.take_events();
    channel.close(5);
    assert_eq!(microphone.take_events(), [MicrophoneEvent::Closed]);
    assert!(microphone.push(&[7; 64]).is_empty());
}

#[test]
fn prefers_one_channel_when_the_server_takes_both() {
    let mono = [1, 0, 1, 0, 0x80, 0xbb, 0, 0, 0, 0x77, 1, 0, 2, 0, 16, 0, 0, 0];
    let microphone = Microphone::default();
    let mut channel = microphone.channel();
    channel.start(5).unwrap();
    channel.process(5, &[1, 2, 0, 0, 0]).unwrap();
    channel.process(5, &formats(&[&XRDP_FORMAT, &mono])).unwrap();
    // The capture format is stereo, the agreed one is not.
    channel.process(5, &open(4, &XRDP_FORMAT)).unwrap();
    assert_eq!(microphone.take_events(), [MicrophoneEvent::Open { rate: 48000, channels: 1 }]);
    assert_eq!(microphone.push(&[0; 8]).len(), 2);

    let changed = channel.process(5, &[7, 1, 0, 0, 0]).unwrap();
    assert_eq!(bytes(&changed), [vec![7, 1, 0, 0, 0]]);
    assert_eq!(microphone.take_events(), [MicrophoneEvent::Open { rate: 44100, channels: 2 }]);
    assert!(microphone.push(&[0; 8]).is_empty());
}

#[test]
fn refuses_what_it_cannot_send_and_skips_nonsense() {
    // A-law only: nothing in common, so an open fails instead of hanging.
    let alaw = [6, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x40, 0x1f, 0, 0, 1, 0, 8, 0, 0, 0];
    let (microphone, mut channel) = agreed(&alaw);
    let answer = bytes(&channel.process(5, &open(4, &alaw)).unwrap());
    assert_eq!(answer, [vec![4, 0x05, 0x40, 0x00, 0x80]]);
    assert!(microphone.take_events().is_empty());

    for bad in [&[][..], &[1, 9, 0, 0, 0], &[2, 0xff, 0xff, 0xff, 0xff], &[3, 1], &[99]] {
        assert!(channel.process(5, bad).unwrap().is_empty());
        assert_eq!(microphone.take_events(), [MicrophoneEvent::Bad]);
    }
}

#[test]
fn opens_again_for_the_next_program() {
    let microphone = Microphone::default();
    let mut channels = DrdynvcClient::new().with_listener(microphone.clone());
    channels.process(&[0x50, 0, 1, 0]).unwrap();
    let create = |id: u8| [&[0x10, id][..], b"AUDIO_INPUT\0"].concat();
    let data = |id: u8, payload: &[u8]| [&[0x30, id][..], payload].concat();
    for id in [5, 5, 6] {
        let answer = channels.process(&create(id)).unwrap();
        assert_eq!(answer[0].encode_unframed_pdu().unwrap(), [0x10, id, 0, 0, 0, 0]);
        for message in [vec![1, 1, 0, 0, 0], formats(&[&XRDP_FORMAT]), open(4, &XRDP_FORMAT)] {
            channels.process(&data(id, &message)).unwrap();
        }
        assert_eq!(microphone.take_events(), [MicrophoneEvent::Open { rate: 44100, channels: 2 }]);
        assert_eq!(microphone.push(&[7; 16]).len(), 2);
        let answer = channels.process(&[0x40, id]).unwrap();
        assert_eq!(answer[0].encode_unframed_pdu().unwrap(), [0x40, id]);
        assert_eq!(microphone.take_events(), [MicrophoneEvent::Closed]);
    }
}
