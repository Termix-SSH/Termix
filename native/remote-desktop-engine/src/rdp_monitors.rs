//! Several monitors: the layout in the first settings and changing it live.

use ironrdp::displaycontrol::pdu::{DisplayControlMonitorLayout, DisplayControlPdu};
use ironrdp::pdu::gcc::{ClientMonitorData, Monitor, MonitorFlags};

use super::*;

/// One monitor in the session's own pixels. The primary one sits at 0, 0.
#[derive(Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct MonitorSpec {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: u32,
    pub primary: bool,
}

/// The size of the picture all of them share.
pub(super) fn bounds(monitors: &[MonitorSpec]) -> Option<DesktopSize> {
    let left = monitors.iter().map(|m| i64::from(m.x)).min()?;
    let top = monitors.iter().map(|m| i64::from(m.y)).min()?;
    let right = monitors.iter().map(|m| i64::from(m.x) + i64::from(m.width)).max()?;
    let bottom = monitors.iter().map(|m| i64::from(m.y) + i64::from(m.height)).max()?;
    Some(DesktopSize {
        width: u16::try_from(right - left).ok()?,
        height: u16::try_from(bottom - top).ok()?,
    })
}

/// The layout for the first settings, whose right and bottom are inclusive.
pub(super) fn first_layout(monitors: &[MonitorSpec]) -> Option<ClientMonitorData> {
    (monitors.len() > 1).then(|| ClientMonitorData {
        monitors: monitors
            .iter()
            .map(|m| Monitor {
                left: m.x,
                top: m.y,
                right: m.x.saturating_add_unsigned(m.width) - 1,
                bottom: m.y.saturating_add_unsigned(m.height) - 1,
                flags: if m.primary { MonitorFlags::PRIMARY } else { MonitorFlags::empty() },
            })
            .collect(),
    })
}

pub(super) fn live_layout(monitors: &[MonitorSpec]) -> Option<DisplayControlMonitorLayout> {
    let entries = monitors
        .iter()
        .map(|m| {
            let entry = if m.primary {
                MonitorLayoutEntry::new_primary(m.width, m.height)
            } else {
                MonitorLayoutEntry::new_secondary(m.width, m.height)
            }
            .ok()?
            .with_position(m.x, m.y)
            .ok()?;
            if (100..=500).contains(&m.scale) {
                entry.with_desktop_scale_factor(m.scale).ok()
            } else {
                Some(entry)
            }
        })
        .collect::<Option<Vec<_>>>()?;
    DisplayControlMonitorLayout::new(&entries).ok()
}

#[wasm_bindgen]
impl RdpClient {
    /// Changes the monitors while connected. False when the server can't, so
    /// the caller reconnects with them in the first settings instead.
    pub fn set_monitors(&mut self, monitors_json: &str) -> bool {
        let Ok(monitors) = serde_json::from_str::<Vec<MonitorSpec>>(monitors_json) else {
            return false;
        };
        let Some(layout) = live_layout(&monitors) else {
            return false;
        };
        let Phase::Active(session) = &mut self.phase else {
            return false;
        };
        let Some(channel) = session
            .stage
            .get_dvc::<DisplayControlClient>()
            .filter(|dvc| dvc.processor().ready())
            .map(|dvc| dvc.channel_id())
        else {
            return false;
        };
        self.send_dynamic(channel, vec![Box::new(DisplayControlPdu::from(layout))]);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn two() -> Vec<MonitorSpec> {
        vec![
            MonitorSpec { x: 0, y: 0, width: 1280, height: 800, scale: 100, primary: true },
            MonitorSpec { x: -1920, y: 0, width: 1920, height: 1080, scale: 150, primary: false },
        ]
    }

    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    fn one_picture_holds_every_monitor() {
        let size = bounds(&two()).unwrap();
        assert_eq!((size.width, size.height), (3200, 1080));
        let first = first_layout(&two()).unwrap();
        assert_eq!(first.monitors[1].left, -1920);
        assert_eq!(first.monitors[1].right, -1);
        assert_eq!(first.monitors[0].bottom, 799);
        assert!(first_layout(&two()[..1]).is_none());
    }

    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    fn a_live_layout_keeps_place_and_scale() {
        let layout = live_layout(&two()).unwrap();
        let second = &layout.monitors()[1];
        assert_eq!(second.position(), Some((-1920, 0)));
        assert_eq!(second.desktop_scale_factor(), Some(150));
        assert!(!second.is_primary());
        let mut small = two();
        small[1].width = 100;
        assert!(live_layout(&small).is_none());
    }
}
