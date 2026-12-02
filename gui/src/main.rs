use gpui::{
    App, Application, Bounds, Context, InteractiveElement, SharedString, StatefulInteractiveElement,
    Styled, TitlebarOptions, Window, WindowBounds, WindowOptions, div, prelude::*, px, rgb, size,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

// ---------------------------------------------------------------------------
// Settings (shared with the Node patcher via the same JSON file)
// ---------------------------------------------------------------------------
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    block_launcher_ads: bool,
    block_launcher_analytics: bool,
    block_launcher_sentry: bool,
    block_in_game_telemetry: bool,
    hardening: bool,
    sandbox: bool,
    no_devtools: bool,
    network_block: bool,
    disable_launcher_desktop_entry: bool,
    lock_privacy: bool,
    hide_sidebar_buttons: bool,
    hide_topbar_search: bool,
    hide_topbar_coins: bool,
    hide_topbar_instances: bool,
    show_banner: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            block_launcher_ads: true,
            block_launcher_analytics: true,
            block_launcher_sentry: true,
            block_in_game_telemetry: true,
            hardening: true,
            sandbox: false,
            no_devtools: false,
            network_block: true,
            disable_launcher_desktop_entry: true,
            lock_privacy: true,
            hide_sidebar_buttons: false,
            hide_topbar_search: false,
            hide_topbar_coins: false,
            hide_topbar_instances: false,
            show_banner: true,
        }
    }
}

fn settings_path() -> PathBuf {
    let base = std::env::var("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".into())).join(".config")
        });
    base.join("lunarshield").join("settings.json")
}

fn load_settings() -> Settings {
    std::fs::read_to_string(settings_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_settings(s: &Settings) {
    let p = settings_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(s) {
        let _ = std::fs::write(p, format!("{text}\n"));
    }
}

// ---------------------------------------------------------------------------
// status --json
// ---------------------------------------------------------------------------
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VerifyInfo {
    #[serde(default)]
    ok: bool,
    #[serde(default)]
    total: u32,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Selected {
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    patched: bool,
    #[serde(default)]
    verify: Option<VerifyInfo>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StatusPayload {
    #[serde(default)]
    settings_path: Option<String>,
    #[serde(default)]
    selected: Option<Selected>,
    #[serde(default)]
    error: Option<String>,
}

fn repo_dir() -> PathBuf {
    if let Ok(p) = std::env::var("LUNARSHIELD_DIR") {
        return PathBuf::from(p);
    }
    if let Some(p) = option_env!("LUNARSHIELD_DIR") {
        return PathBuf::from(p);
    }
    let mut dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));
    for _ in 0..8 {
        if let Some(d) = &dir {
            if d.join("bin/lunarshield.mjs").exists() {
                return d.clone();
            }
            dir = d.parent().map(Path::to_path_buf);
        } else {
            break;
        }
    }
    PathBuf::from("/home/codersoft/rvls/lunarshield")
}

fn tail(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("done")
        .trim()
        .to_string()
}

fn load_status(repo: &Path) -> StatusPayload {
    let out = Command::new("node")
        .current_dir(repo)
        .args(["bin/lunarshield.mjs", "status", "--json"])
        .output();
    match out {
        Ok(o) if o.status.success() => serde_json::from_slice(&o.stdout).unwrap_or_default(),
        _ => StatusPayload {
            error: Some("could not read status".into()),
            ..Default::default()
        },
    }
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------
struct ShieldApp {
    repo: PathBuf,
    settings: Settings,
    status: StatusPayload,
    message: SharedString,
    busy: bool,
}

impl ShieldApp {
    fn new(repo: PathBuf) -> Self {
        let status = load_status(&repo);
        Self {
            repo,
            settings: load_settings(),
            status,
            message: "Ready".into(),
            busy: false,
        }
    }

    fn persist(&self) {
        save_settings(&self.settings);
    }

    fn spawn_command(&mut self, args: &[&'static str], ok_prefix: &'static str, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        self.message = "Working…".into();
        let repo = self.repo.clone();
        let argv: Vec<&'static str> = args.to_vec();
        let task = cx.background_executor().spawn(async move {
            Command::new("node")
                .current_dir(&repo)
                .arg("bin/lunarshield.mjs")
                .args(argv)
                .output()
                .map_err(|e| e.to_string())
        });
        cx.spawn(async move |this, cx| {
            let res = task.await;
            let _ = this.update(cx, |state, cx| {
                state.busy = false;
                match res {
                    Ok(o) if o.status.success() => {
                        state.status = load_status(&state.repo);
                        state.message = format!("{ok_prefix} — {}", tail(&o.stdout)).into();
                    }
                    Ok(o) => {
                        state.message = format!("Failed — {}", tail(&o.stderr)).into();
                    }
                    Err(e) => {
                        state.message = format!("Failed — {e}").into();
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn apply(&mut self, cx: &mut Context<Self>) {
        // Save first so the patcher uses exactly what is on screen.
        self.persist();
        self.spawn_command(&["patch", "--force"], "Patched", cx);
    }

    fn refresh(&mut self, cx: &mut Context<Self>) {
        self.spawn_command(&["status", "--json"], "Refreshed", cx);
    }

    fn install_auto(&mut self, cx: &mut Context<Self>) {
        self.persist();
        self.spawn_command(&["autopatch", "--desktop", "--force"], "Auto-patch launcher installed", cx);
    }

    fn launch(&mut self, _cx: &mut Context<Self>) {
        // Detached: the client outlives the settings window.
        let _ = Command::new("node")
            .current_dir(&self.repo)
            .args(["bin/lunarshield.mjs", "run"])
            .spawn();
        self.message = "Launching Lunar Client…".into();
    }

    fn toggle_row(
        &self,
        cx: &mut Context<Self>,
        label: &'static str,
        desc: &'static str,
        value: bool,
        field: fn(&mut ShieldApp) -> &mut bool,
    ) -> impl IntoElement {
        let (pill, text_color) = if value {
            (rgb(0x2ea043), rgb(0x3fb950))
        } else {
            (rgb(0x30363d), rgb(0x8b98a5))
        };
        div()
            .flex()
            .justify_between()
            .items_center()
            .px_4()
            .py_3()
            .mb_2()
            .rounded_lg()
            .bg(rgb(0x161b22))
            .border_1()
            .border_color(rgb(0x21262d))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .flex_1()
                    .child(div().text_sm().text_color(rgb(0xe6edf3)).child(label))
                    .child(div().text_xs().text_color(rgb(0x8b98a5)).child(desc)),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_2()
                    .cursor_pointer()
                    .id(label)
                    .on_click(cx.listener(
                        move |this: &mut ShieldApp, _: &gpui::ClickEvent, _: &mut Window, cx: &mut Context<ShieldApp>| {
                            let b = field(this);
                            *b = !*b;
                            this.persist();
                            this.message = "Settings saved".into();
                            cx.notify();
                        },
                    ))
                    .child(div().w(px(46.)).h(px(24.)).rounded_md().bg(pill))
                    .child(
                        div()
                            .w(px(30.))
                            .text_xs()
                            .text_color(text_color)
                            .child(if value { "ON" } else { "OFF" }),
                    ),
            )
    }

    fn action_button(
        &self,
        cx: &mut Context<Self>,
        label: &'static str,
        primary: bool,
        action: fn(&mut ShieldApp, &mut Context<ShieldApp>),
    ) -> impl IntoElement {
        let bg = if primary { rgb(0x238636) } else { rgb(0x21262d) };
        let fg = if primary { rgb(0xffffff) } else { rgb(0xe6edf3) };
        div()
            .px_4()
            .py_2()
            .rounded_md()
            .bg(bg)
            .text_sm()
            .text_color(fg)
            .cursor_pointer()
            .id(label)
            .active(|this| this.opacity(0.8))
            .child(label)
            .on_click(cx.listener(
                move |this: &mut ShieldApp, _: &gpui::ClickEvent, _: &mut Window, cx: &mut Context<ShieldApp>| {
                    action(this, cx);
                    cx.notify();
                },
            ))
    }
}

impl Render for ShieldApp {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let (version, path, patched, verify) = match &self.status.selected {
            Some(s) => (
                s.version.clone().unwrap_or_else(|| "?".into()),
                s.path.clone().unwrap_or_default(),
                s.patched,
                s.verify
                    .as_ref()
                    .map(|v| (v.ok, v.total))
                    .unwrap_or((false, 0)),
            ),
            None => (
                "not found".to_string(),
                self.status
                    .error
                    .clone()
                    .unwrap_or_else(|| "no Lunar Client AppImage detected".into()),
                false,
                (false, 0),
            ),
        };
        let status_color = if patched && verify.0 {
            rgb(0x3fb950)
        } else if patched {
            rgb(0xd29922)
        } else {
            rgb(0x8b98a5)
        };
        let status_label = if patched && verify.0 {
            "PATCHED"
        } else if patched {
            "NEEDS RE-PATCH"
        } else {
            "NOT PATCHED"
        };

        div()
            .size_full()
            .bg(rgb(0x0d1117))
            .text_color(rgb(0xe6edf3))
            .p(px(22.))
            .flex()
            .flex_col()
            .child(
                div()
                    .flex()
                    .justify_between()
                    .items_center()
                    .mb_4()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap_1()
                            .child(div().text_xl().child("LunarShield"))
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(rgb(0x8b98a5))
                                    .child("Patcher for Lunar Client — launcher + lunar.jar"),
                            ),
                    )
                    .child(
                        div()
                            .px_3()
                            .py_1()
                            .rounded_full()
                            .bg(rgb(0x161b22))
                            .text_xs()
                            .text_color(status_color)
                            .child(status_label),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_4()
                    .mb_4()
                    .rounded_lg()
                    .bg(rgb(0x161b22))
                    .border_1()
                    .border_color(rgb(0x21262d))
                    .child(
                        div()
                            .flex()
                            .gap_2()
                            .items_center()
                            .child(div().text_sm().text_color(rgb(0xe6edf3)).child(format!("Lunar Client {version}")))
                            .child(div().text_xs().text_color(status_color).child(if verify.0 {
                                format!("· {} checks passed", verify.1)
                            } else {
                                "· click Apply to patch".into()
                            })),
                    )
                    .child(div().text_xs().text_color(rgb(0x8b98a5)).child(path)),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .id("settings-list")
                    .overflow_y_scroll()
                    .child(self.toggle_row(cx, "Block launcher ads", "Overwolf CRN, Playwire promotions, ad metadata", self.settings.block_launcher_ads, |s| &mut s.settings.block_launcher_ads))
                    .child(self.toggle_row(cx, "Block launcher analytics", "analytics.lunarclientprod.com + sendEvent()", self.settings.block_launcher_analytics, |s| &mut s.settings.block_launcher_analytics))
                    .child(self.toggle_row(cx, "Block launcher Sentry", "Main + renderer crash/error uploads", self.settings.block_launcher_sentry, |s| &mut s.settings.block_launcher_sentry))
                    .child(self.toggle_row(cx, "Block in-game telemetry", "Rewrites lunar.jar Segment/Apollo/Sentry hosts at launch", self.settings.block_in_game_telemetry, |s| &mut s.settings.block_in_game_telemetry))
                    .child(self.toggle_row(cx, "Electron hardening", "Permissions, navigation, webviews, external opens", self.settings.hardening, |s| &mut s.settings.hardening))
                    .child(self.toggle_row(cx, "Renderer sandbox", "app.enableSandbox()", self.settings.sandbox, |s| &mut s.settings.sandbox))
                    .child(self.toggle_row(cx, "Disable devtools", "Close devtools windows in the patched app", self.settings.no_devtools, |s| &mut s.settings.no_devtools))
                    .child(self.toggle_row(cx, "Network deny-list", "Cancel analytics/Sentry/Overwolf/Playwire requests", self.settings.network_block, |s| &mut s.settings.network_block))
                    .child(self.toggle_row(cx, "Hide launcher menu entry", "Stop Lunar writing its own duplicate menu entry", self.settings.disable_launcher_desktop_entry, |s| &mut s.settings.disable_launcher_desktop_entry))
                    .child(self.toggle_row(cx, "Lock privacy settings", "Force no-one visibility, friend requests off, and mark the settings as disabled", self.settings.lock_privacy, |s| &mut s.settings.lock_privacy))
                    .child(self.toggle_row(cx, "Hide sidebar buttons", "Hide Launchpad, Servers, Versions, Explore, Store, News", self.settings.hide_sidebar_buttons, |s| &mut s.settings.hide_sidebar_buttons))
                    .child(self.toggle_row(cx, "Hide top bar search", "Hide the launcher search box", self.settings.hide_topbar_search, |s| &mut s.settings.hide_topbar_search))
                    .child(self.toggle_row(cx, "Hide top bar coins", "Hide the coin balance in the top bar", self.settings.hide_topbar_coins, |s| &mut s.settings.hide_topbar_coins))
                    .child(self.toggle_row(cx, "Hide running-instance pill", "Hide the running-instances indicator", self.settings.hide_topbar_instances, |s| &mut s.settings.hide_topbar_instances))
                    .child(self.toggle_row(cx, "Show LunarShield banner", "Display 'ads, telemetry and privacy disabled by LunarShield' on top", self.settings.show_banner, |s| &mut s.settings.show_banner)),
            )
            .child(
                div()
                    .flex()
                    .gap_2()
                    .items_center()
                    .mt_4()
                    .child(self.action_button(cx, "Refresh", false, |s, cx| s.refresh(cx)))
                    .child(self.action_button(cx, "Apply patches", true, |s, cx| s.apply(cx)))
                    .child(self.action_button(cx, "Launch", false, |s, cx| s.launch(cx)))
                    .child(self.action_button(cx, "Auto-patch launcher", false, |s, cx| s.install_auto(cx))),
            )
            .child(
                div()
                    .mt_2()
                    .text_xs()
                    .text_color(rgb(0x6e7681))
                    .child("Gearlever builds use the release defaults; the Auto-patch launcher applies these settings on every launch."),
            )
            .child(
                div()
                    .mt_3()
                    .text_xs()
                    .text_color(if self.busy { rgb(0xd29922) } else { rgb(0x8b98a5) })
                    .child(self.message.clone()),
            )
    }
}

fn main() {
    let repo = repo_dir();
    Application::new().run(move |cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(880.0), px(760.0)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar: Some(TitlebarOptions {
                    title: Some("LunarShield".into()),
                    ..Default::default()
                }),
                ..Default::default()
            },
            |_, cx| cx.new(|_| ShieldApp::new(repo.clone())),
        )
        .unwrap();
        cx.activate(true);
    });
}
