use gpui::{
    AnyElement, App, Application, Bounds, Context, FocusHandle, InteractiveElement, KeyDownEvent,
    SharedString, StatefulInteractiveElement, Styled, TitlebarOptions, Window, WindowBounds,
    WindowOptions, div, prelude::*, px, rgb, size,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

const SIDEBAR_ITEMS: &[&str] = &[
    "Launchpad",
    "Servers",
    "Versions",
    "Explore",
    "Settings",
    "Lunar Client News",
    "Lunar Client Store",
    "Satellite",
];

const BG: u32 = 0x0b0b0d;
const PANEL: u32 = 0x0f0f11;
const CARD: u32 = 0x17171a;
const BORDER: u32 = 0x26262b;
const TEXT: u32 = 0xf4f4f5;
const MUTED: u32 = 0x8b8b93;
const ACCENT: u32 = 0x22c55e;
const ACCENT_DIM: u32 = 0x163a24;

// ---------------------------------------------------------------------------
// Settings (shared with the Node patcher via the same JSON file)
// ---------------------------------------------------------------------------
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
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
    #[serde(default = "default_perf_profile")]
    perf_profile: String,
    #[serde(default)]
    vanilla_main_menu: bool,
    #[serde(default = "default_true")]
    hide_ingame_promos: bool,
    hide_sidebar_items: Vec<String>,
    hide_topbar_search: bool,
    hide_topbar_coins: bool,
    hide_topbar_instances: bool,
    hide_launchpad_news: bool,
    hide_gift_count: bool,
    hide_launch_background: bool,
    hide_launcher_promos: bool,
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
            perf_profile: default_perf_profile(),
            vanilla_main_menu: false,
            hide_ingame_promos: true,
            hide_sidebar_items: Vec::new(),
            hide_topbar_search: false,
            hide_topbar_coins: false,
            hide_topbar_instances: false,
            hide_launchpad_news: false,
            hide_gift_count: false,
            hide_launch_background: false,
            hide_launcher_promos: false,
        }
    }
}

fn default_perf_profile() -> String {
    "balanced".to_string()
}

fn default_true() -> bool {
    true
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

fn client_pids() -> Vec<u32> {
    #[cfg(target_os = "windows")]
    {
        let out = Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq lunarclient.exe", "/FO", "CSV", "/NH"])
            .output();
        let mut pids = Vec::new();
        if let Ok(o) = out {
            for line in String::from_utf8_lossy(&o.stdout).lines() {
                let f: Vec<&str> = line.split("\",\"").collect();
                if f.len() > 1 {
                    if let Ok(p) = f[1].trim_matches('"').parse::<u32>() {
                        pids.push(p);
                    }
                }
            }
        }
        pids
    }
    #[cfg(not(target_os = "windows"))]
    {
        match Command::new("pgrep").args(["-x", "lunarclient"]).output() {
            Ok(o) => String::from_utf8_lossy(&o.stdout)
                .lines()
                .filter_map(|l| l.trim().parse::<u32>().ok())
                .collect(),
            Err(_) => Vec::new(),
        }
    }
}

fn client_running() -> bool {
    !client_pids().is_empty()
}

#[allow(unused_variables)]
fn stop_client(force: bool) {
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("taskkill")
            .args(["/IM", "lunarclient.exe", "/F"])
            .status();
    }
    #[cfg(not(target_os = "windows"))]
    {
        for pat in ["mount_lunar", "lunar_client_lunarshield"] {
            let _ = Command::new("pkill").arg("-f").arg(pat).status();
        }
        let mut cmd = Command::new("pkill");
        if force {
            cmd.arg("-9");
        }
        let _ = cmd.arg("-x").arg("lunarclient").status();
    }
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
// Sections
// ---------------------------------------------------------------------------
#[derive(Clone, Copy, PartialEq, Eq)]
enum Section {
    General,
    Privacy,
    Ads,
    Interface,
    Performance,
    Advanced,
}

impl Section {
    const ALL: [Section; 6] = [
        Section::General,
        Section::Privacy,
        Section::Ads,
        Section::Interface,
        Section::Performance,
        Section::Advanced,
    ];

    fn label(self) -> &'static str {
        match self {
            Section::General => "General",
            Section::Privacy => "Privacy",
            Section::Ads => "Ads",
            Section::Interface => "Interface",
            Section::Performance => "Performance",
            Section::Advanced => "Advanced",
        }
    }

    fn subtitle(self) -> &'static str {
        match self {
            Section::General => "Launcher integration and status",
            Section::Privacy => "Telemetry, analytics and privacy locking",
            Section::Ads => "Ad surfaces served by Lunar/Overwolf/Playwire",
            Section::Interface => "What the launcher shows you",
            Section::Performance => "In-game FPS profile (options.txt + Lunar settings)",
            Section::Advanced => "Electron security and network hardening",
        }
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
    section: Section,
    search: String,
    focus: FocusHandle,
}

impl ShieldApp {
    fn new(repo: PathBuf, cx: &mut Context<Self>) -> Self {
        let status = load_status(&repo);
        Self {
            repo,
            settings: load_settings(),
            status,
            message: "Ready".into(),
            busy: false,
            section: Section::General,
            search: String::new(),
            focus: cx.focus_handle(),
        }
    }

    fn persist(&mut self) {
        save_settings(&self.settings);
    }

    fn matches(&self, text: &str) -> bool {
        let q = self.search.trim().to_lowercase();
        q.is_empty() || text.to_lowercase().contains(&q)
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
                        state.message = ok_prefix.into();
                    }
                    Ok(_) => {
                        state.message = "Failed — check lunarshield logs".into();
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
        if self.busy {
            return;
        }
        self.persist();
        self.busy = true;
        self.message = "Applying patches…".into();
        let repo = self.repo.clone();
        let task = cx.background_executor().spawn(async move {
            // 1. Stop the old client and wait for it to actually exit.
            stop_client(false);
            for i in 0..24 {
                if !client_running() {
                    break;
                }
                if i == 12 {
                    stop_client(true);
                }
                std::thread::sleep(Duration::from_millis(500));
            }
            if client_running() {
                stop_client(true);
                std::thread::sleep(Duration::from_millis(1000));
            }

            // 2. Patch with the saved settings.
            let patched = match Command::new("node")
                .current_dir(&repo)
                .args(["bin/lunarshield.mjs", "patch", "--force"])
                .output()
            {
                Ok(o) => o.status.success(),
                Err(_) => false,
            };
            if !patched {
                return Err("patch failed".to_string());
            }

            // 3. Launch, verify a NEW client process appears, retry up to 3 times.
            let state_dir = std::env::var("XDG_STATE_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|_| {
                    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".into()))
                        .join(".local/state")
                })
                .join("lunarshield");
            let _ = std::fs::create_dir_all(&state_dir);
            let log_path = state_dir.join("restart.log");

            for attempt in 0..3 {
                // Never let a dying previous instance count as "started".
                for _ in 0..20 {
                    if client_pids().is_empty() {
                        break;
                    }
                    stop_client(true);
                    std::thread::sleep(Duration::from_millis(500));
                }
                let before = client_pids();

                let mut cmd = Command::new("node");
                let args: Vec<&str> = match attempt {
                    0 => vec!["bin/lunarshield.mjs", "run"],
                    1 => vec!["bin/lunarshield.mjs", "run", "--", "--ozone-platform=x11"],
                    _ => {
                        if std::env::var("WAYLAND_DISPLAY").is_ok() {
                            vec!["bin/lunarshield.mjs", "run", "--", "--ozone-platform=wayland"]
                        } else {
                            vec!["bin/lunarshield.mjs", "run", "--", "--ozone-platform=x11"]
                        }
                    }
                };
                let _ = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&log_path)
                    .and_then(|mut f| {
                        use std::io::Write;
                        writeln!(
                            f,
                            "--- lunarshield: attempt {}/3: node {} ---",
                            attempt + 1,
                            args.join(" ")
                        )
                    });
                cmd.current_dir(&repo).args(&args);
                if let Ok(f) = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&log_path)
                {
                    if let Ok(f2) = f.try_clone() {
                        cmd.stdout(Stdio::from(f));
                        cmd.stderr(Stdio::from(f2));
                    }
                }
                let mut child = match cmd.spawn() {
                    Ok(c) => c,
                    Err(e) => {
                        let _ = std::fs::OpenOptions::new()
                            .create(true)
                            .append(true)
                            .open(&log_path)
                            .and_then(|mut f| {
                                use std::io::Write;
                                writeln!(f, "--- spawn failed: {e} ---")
                            });
                        continue;
                    }
                };
                let mut started = false;
                for _ in 0..90 {
                    // A new PID (not present before this attempt) is the only
                    // reliable signal; the old process may still be exiting.
                    if client_pids().iter().any(|p| !before.contains(p)) {
                        started = true;
                        break;
                    }
                    if let Ok(Some(_)) = child.try_wait() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(500));
                }
                if started {
                    return Ok(());
                }
                let _ = child.kill();
                let _ = child.wait();
                stop_client(true);
                std::thread::sleep(Duration::from_millis(1000));
            }
            Err("restart failed".to_string())
        });
        cx.spawn(async move |this, cx| {
            let res = task.await;
            let _ = this.update(cx, |state, cx| {
                state.busy = false;
                match res {
                    Ok(()) => {
                        state.status = load_status(&state.repo);
                        state.message = "Patches applied — Lunar Client restarted".into();
                    }
                    Err(_) => {
                        state.message =
                            "Restart failed after 3 tries — see ~/.local/state/lunarshield/restart.log"
                                .into();
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn refresh(&mut self, cx: &mut Context<Self>) {
        self.spawn_command(&["status", "--json"], "Refreshed", cx);
    }

    fn install_auto(&mut self, cx: &mut Context<Self>) {
        self.persist();
        self.spawn_command(&["autopatch", "--desktop", "--force"], "Auto-patch launcher installed", cx);
    }

    fn launch(&mut self, _cx: &mut Context<Self>) {
        let _ = Command::new("node")
            .current_dir(&self.repo)
            .args(["bin/lunarshield.mjs", "run"])
            .spawn();
        self.message = "Launching Lunar Client…".into();
    }

    fn on_search_key(&mut self, event: &KeyDownEvent, _window: &mut Window, cx: &mut Context<Self>) {
        let k = &event.keystroke;
        if k.key == "backspace" {
            self.search.pop();
        } else if k.key == "escape" {
            self.search.clear();
        } else if let Some(ch) = &k.key_char {
            if !k.modifiers.control && !k.modifiers.platform && !k.modifiers.alt {
                self.search.push_str(ch);
            }
        }
        cx.notify();
    }

    fn switch(&self, on: bool) -> impl IntoElement {
        let (bg, fg) = if on {
            (rgb(ACCENT), rgb(ACCENT))
        } else {
            (rgb(0x3f3f46), rgb(MUTED))
        };
        div()
            .flex()
            .items_center()
            .gap_2()
            .child(
                div()
                    .w(px(42.))
                    .h(px(22.))
                    .rounded_full()
                    .bg(bg),
            )
            .child(
                div()
                    .w(px(26.))
                    .text_xs()
                    .text_color(fg)
                    .child(if on { "ON" } else { "OFF" }),
            )
    }

    fn toggle_row(
        &self,
        cx: &mut Context<Self>,
        label: &'static str,
        _desc: &'static str,
        value: bool,
        field: fn(&mut ShieldApp) -> &mut bool,
    ) -> impl IntoElement {
        div()
            .flex()
            .justify_between()
            .items_center()
            .px_4()
            .py_3()
            .mb_2()
            .rounded_lg()
            .bg(rgb(CARD))
            .border_1()
            .border_color(rgb(BORDER))
            .child(div().text_sm().text_color(rgb(TEXT)).child(label))
            .child(
                div()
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
                    .child(self.switch(value)),
            )
    }

    fn profile_row(
        &self,
        cx: &mut Context<Self>,
        label: &'static str,
        _desc: &'static str,
        value: &'static str,
    ) -> impl IntoElement {
        let on = self.settings.perf_profile == value;
        div()
            .flex()
            .justify_between()
            .items_center()
            .px_4()
            .py_3()
            .mb_2()
            .rounded_lg()
            .bg(rgb(CARD))
            .border_1()
            .border_color(rgb(BORDER))
            .child(div().text_sm().text_color(rgb(TEXT)).child(label))
            .child(
                div()
                    .cursor_pointer()
                    .id(label)
                    .on_click(cx.listener(
                        move |this: &mut ShieldApp, _: &gpui::ClickEvent, _: &mut Window, cx: &mut Context<ShieldApp>| {
                            this.settings.perf_profile = value.to_string();
                            this.persist();
                            this.message = "Settings saved — press Apply".into();
                            cx.notify();
                        },
                    ))
                    .child(self.switch(on)),
            )
    }

    fn member_row(&self, cx: &mut Context<Self>, item: &'static str) -> impl IntoElement {
        let on = self.settings.hide_sidebar_items.iter().any(|x| x == item);
        div()
            .flex()
            .justify_between()
            .items_center()
            .px_4()
            .py_2()
            .mb_2()
            .rounded_lg()
            .bg(rgb(CARD))
            .border_1()
            .border_color(rgb(BORDER))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .flex_1()
                    .child(div().text_sm().text_color(rgb(TEXT)).child(item)),
            )
            .child(
                div()
                    .cursor_pointer()
                    .id(item)
                    .on_click(cx.listener(
                        move |this: &mut ShieldApp, _: &gpui::ClickEvent, _: &mut Window, cx: &mut Context<ShieldApp>| {
                            if let Some(i) = this.settings.hide_sidebar_items.iter().position(|x| x == item) {
                                this.settings.hide_sidebar_items.remove(i);
                            } else {
                                this.settings.hide_sidebar_items.push(item.to_string());
                            }
                            this.persist();
                            this.message = "Settings saved".into();
                            cx.notify();
                        },
                    ))
                    .child(self.switch(on)),
            )
    }

    fn locked_row(&self, label: &'static str, _desc: &'static str) -> impl IntoElement {
        div()
            .flex()
            .justify_between()
            .items_center()
            .px_4()
            .py_3()
            .mb_2()
            .rounded_lg()
            .bg(rgb(CARD))
            .border_1()
            .border_color(rgb(BORDER))
            .opacity(0.45)
            .child(div().text_sm().text_color(rgb(TEXT)).child(label))
            .child(self.switch(false))
    }

    fn section_rows(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let mut rows: Vec<AnyElement> = Vec::new();
        match self.section {
            Section::General => {
                if self.matches("Hide launcher menu entry") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Hide launcher menu entry",
                            "Stop Lunar writing its own duplicate \"Lunar Client\" menu entry",
                            self.settings.disable_launcher_desktop_entry,
                            |s| &mut s.settings.disable_launcher_desktop_entry,
                        )
                        .into_any_element(),
                    );
                }
            }
            Section::Privacy => {
                if self.matches("Launcher analytics") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Block launcher analytics",
                            "analytics.lunarclientprod.com + sendEvent()",
                            self.settings.block_launcher_analytics,
                            |s| &mut s.settings.block_launcher_analytics,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Launcher Sentry") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Block launcher Sentry",
                            "Main + renderer crash/error uploads",
                            self.settings.block_launcher_sentry,
                            |s| &mut s.settings.block_launcher_sentry,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("In-game telemetry") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Block in-game telemetry",
                            "Rewrite lunar.jar Segment/Apollo/Sentry hosts before the JVM starts",
                            self.settings.block_in_game_telemetry,
                            |s| &mut s.settings.block_in_game_telemetry,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Lock privacy settings") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Lock privacy settings",
                            "Force no-one visibility, friend requests off, and mark the settings as disabled",
                            self.settings.lock_privacy,
                            |s| &mut s.settings.lock_privacy,
                        )
                        .into_any_element(),
                    );
                }
            }
            Section::Ads => {
                if self.matches("Block launcher ads") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Block launcher ads",
                            "Overwolf CRN, Playwire promotions, layout ad metadata",
                            self.settings.block_launcher_ads,
                            |s| &mut s.settings.block_launcher_ads,
                        )
                        .into_any_element(),
                    );
                }
            }
            Section::Interface => {
                for item in SIDEBAR_ITEMS {
                    if self.matches(item) {
                        rows.push(self.member_row(cx, item).into_any_element());
                    }
                }
                if self.matches("Hide top bar search") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Hide top bar search",
                            "Hide the launcher search box",
                            self.settings.hide_topbar_search,
                            |s| &mut s.settings.hide_topbar_search,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Hide top bar coins") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Hide top bar coins",
                            "Hide the coin balance in the top bar",
                            self.settings.hide_topbar_coins,
                            |s| &mut s.settings.hide_topbar_coins,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Hide running-instance pill") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Hide running-instance pill",
                            "Hide the running-instances indicator",
                            self.settings.hide_topbar_instances,
                            |s| &mut s.settings.hide_topbar_instances,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Vanilla in-game main menu") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Vanilla in-game main menu",
                            "Use the vanilla main-menu style instead of Lunar's custom menu",
                            self.settings.vanilla_main_menu,
                            |s| &mut s.settings.vanilla_main_menu,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Hide in-game gift/promo overlays") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Hide in-game gift/promo overlays",
                            "Remove the Gift Gauntlet panel, gift counter and corner promo cards from the in-game menu",
                            self.settings.hide_ingame_promos,
                            |s| &mut s.settings.hide_ingame_promos,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Hide launchpad news") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Hide launchpad news",
                            "Remove the Latest News grid from the Launchpad page",
                            self.settings.hide_launchpad_news,
                            |s| &mut s.settings.hide_launchpad_news,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Hide gift count") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Hide gift count",
                            "Remove the gift-gauntlet counter from the top bar",
                            self.settings.hide_gift_count,
                            |s| &mut s.settings.hide_gift_count,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Hide launch background art") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Hide launch background art",
                            "Plain hero background instead of the animated artwork",
                            self.settings.hide_launch_background,
                            |s| &mut s.settings.hide_launch_background,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Hide ads and promotions") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Hide ads and promotions",
                            "Ad slots, hosting banners, promo cards and 'Read more' news blocks",
                            self.settings.hide_launcher_promos,
                            |s| &mut s.settings.hide_launcher_promos,
                        )
                        .into_any_element(),
                    );
                }
            }
            Section::Performance => {
                if self.matches("Performance profile") {
                    rows.push(
                        self.profile_row(
                            cx,
                            "Off — keep Lunar defaults",
                            "Remove every LunarShield performance change",
                            "off",
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Balanced profile") {
                    rows.push(
                        self.profile_row(
                            cx,
                            "Balanced — big FPS win",
                            "Render distance 10, fast graphics, no entity shadows, G1 GC",
                            "balanced",
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Max FPS profile") {
                    rows.push(
                        self.profile_row(
                            cx,
                            "Max FPS — lowest settings",
                            "Render distance 6, no clouds/mipmaps, cosmetics self-only",
                            "max",
                        )
                        .into_any_element(),
                    );
                }
            }
            Section::Advanced => {
                if self.matches("Electron hardening") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Electron hardening",
                            "Permissions, navigation, webviews, external opens",
                            self.settings.hardening,
                            |s| &mut s.settings.hardening,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Renderer sandbox") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Renderer sandbox",
                            "app.enableSandbox()",
                            self.settings.sandbox,
                            |s| &mut s.settings.sandbox,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Disable devtools") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Disable devtools",
                            "Close devtools windows in the patched app",
                            self.settings.no_devtools,
                            |s| &mut s.settings.no_devtools,
                        )
                        .into_any_element(),
                    );
                }
                if self.matches("Network deny-list") {
                    rows.push(
                        self.toggle_row(
                            cx,
                            "Network deny-list",
                            "Cancel analytics/Sentry/Overwolf/Playwire requests",
                            self.settings.network_block,
                            |s| &mut s.settings.network_block,
                        )
                        .into_any_element(),
                    );
                }
            }
        }
        rows
    }

    fn action_button(
        &self,
        cx: &mut Context<Self>,
        label: &'static str,
        primary: bool,
        action: fn(&mut ShieldApp, &mut Context<ShieldApp>),
    ) -> impl IntoElement {
        let bg = if primary { rgb(ACCENT) } else { rgb(0x242428) };
        let fg = if primary { rgb(0x07130b) } else { rgb(TEXT) };
        div()
            .px_4()
            .py_2()
            .rounded_md()
            .bg(bg)
            .text_sm()
            .text_color(fg)
            .cursor_pointer()
            .id(label)
            .active(|this| this.opacity(0.85))
            .child(label)
            .on_click(cx.listener(
                move |this: &mut ShieldApp, _: &gpui::ClickEvent, _: &mut Window, cx: &mut Context<ShieldApp>| {
                    action(this, cx);
                    cx.notify();
                },
            ))
    }

    fn nav_item(&self, cx: &mut Context<Self>, section: Section) -> impl IntoElement {
        let active = self.section == section;
        div()
            .px_3()
            .py_2()
            .mb_1()
            .rounded_md()
            .bg(if active { rgb(0x1c1c20) } else { rgb(PANEL) })
            .text_sm()
            .text_color(if active { rgb(TEXT) } else { rgb(MUTED) })
            .cursor_pointer()
            .id(section.label())
            .child(section.label())
            .on_click(cx.listener(
                move |this: &mut ShieldApp, _: &gpui::ClickEvent, _: &mut Window, cx: &mut Context<ShieldApp>| {
                    this.section = section;
                    cx.notify();
                },
            ))
    }
}

impl Render for ShieldApp {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let rows = self.section_rows(cx);
        let navs: Vec<AnyElement> = Section::ALL
            .iter()
            .map(|s| self.nav_item(cx, *s).into_any_element())
            .collect();

        div()
            .size_full()
            .bg(rgb(BG))
            .text_color(rgb(TEXT))
            .font_family("JetBrains Mono")
            .flex()
            .flex_col()
            // header
            .child(
                div()
                    .px_6()
                    .py_4()
                    .border_b_1()
                    .border_color(rgb(BORDER))
                    .child(div().text_xl().text_color(rgb(TEXT)).child("Settings")),
            )
            // body
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    .child(
                        div()
                            .w(px(210.))
                            .h_full()
                            .bg(rgb(PANEL))
                            .border_r_1()
                            .border_color(rgb(BORDER))
                            .p_3()
                            .flex()
                            .flex_col()
                            .children(navs),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .min_h_0()
                            .p_5()
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_2()
                                    .px_3()
                                    .py_2()
                                    .mb_4()
                                    .rounded_md()
                                    .bg(rgb(PANEL))
                                    .border_1()
                                    .border_color(rgb(BORDER))
                                    .track_focus(&self.focus)
                                    .id("search-box")
                                    .on_click(cx.listener(
                                        |this: &mut ShieldApp, _: &gpui::ClickEvent, window: &mut Window, _cx: &mut Context<ShieldApp>| {
                                            this.focus.focus(window);
                                        },
                                    ))
                                    .on_key_down(cx.listener(Self::on_search_key))
                                    .child(
                                        div()
                                            .text_sm()
                                            .text_color(if self.search.is_empty() { rgb(0x5f5f68) } else { rgb(TEXT) })
                                            .child(if self.search.is_empty() {
                                                "Search settings…".to_string()
                                            } else {
                                                self.search.clone()
                                            }),
                                    ),
                            )
                            .child(
                                div()
                                    .flex()
                                    .flex_col()
                                    .gap_1()
                                    .mb_3()
                                    .child(
                                        div()
                                            .text_lg()
                                            .text_color(rgb(TEXT))
                                            .child(self.section.label()),
                                    ),
                            )
                            .child(
                                div()
                                    .flex()
                                    .flex_col()
                                    .flex_1()
                                    .min_h_0()
                                    .id("settings-rows")
                                    .overflow_y_scroll()
                                    .children(rows),
                            ),
                    ),
            )
            // footer
            .child(
                div()
                    .flex()
                    .justify_between()
                    .items_center()
                    .px_6()
                    .py_3()
                    .border_t_1()
                    .border_color(rgb(BORDER))
                    .child(
                        div()
                            .text_xs()
                            .text_color(if self.busy { rgb(0xd29922) } else { rgb(MUTED) })
                            .child(self.message.clone()),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_2()
                            .child(self.action_button(cx, "Refresh", false, |s, cx| s.refresh(cx)))
                            .child(self.action_button(cx, "Auto-patch launcher", false, |s, cx| s.install_auto(cx)))
                            .child(self.action_button(cx, "Launch", false, |s, cx| s.launch(cx)))
                            .child(self.action_button(cx, "Apply patches", true, |s, cx| s.apply(cx))),
                    ),
            )
    }
}

fn main() {
    let repo = repo_dir();
    Application::new().run(move |cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(860.0), px(520.0)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar: Some(TitlebarOptions {
                    title: Some("LunarShield Settings".into()),
                    ..Default::default()
                }),
                ..Default::default()
            },
            |_, cx| cx.new(|cx| ShieldApp::new(repo.clone(), cx)),
        )
        .unwrap();
        cx.activate(true);
    });
}
