mod platform;
use frametape_review::server::AppServer;
use std::path::PathBuf;
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::run_return::EventLoopExtRunReturn,
    window::WindowBuilder,
};
use wry::WebViewBuilder;
#[cfg(target_os = "linux")]
use {tao::platform::unix::WindowExtUnix, wry::WebViewBuilderExtUnix};

#[derive(Debug)]
enum Action {
    OpenFile,
    OpenFolder,
    LeaveReady(bool),
}

enum Leave {
    Open(PathBuf),
    Close,
}

impl Leave {
    fn request(self, pending: &mut Option<Self>, view: &wry::WebView) {
        if pending.is_some() {
            return;
        }
        *pending = Some(self);
        if let Err(error) = view.evaluate_script(
            "Promise.resolve().then(() => window.frametapePrepareLeave?.() ?? true)\
             .then(window.frametapeNative.leave, () => window.frametapeNative.leave(false))",
        ) {
            *pending = None;
            rfd::MessageDialog::new()
                .set_title("Cannot finish autosaving")
                .set_description(error.to_string())
                .show();
        }
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    platform::prepare();
    let path = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join("Videos/Frametape")
        });
    if !path.exists() && path.extension().is_none() {
        std::fs::create_dir_all(&path)?;
    }
    let server = AppServer::start(path, 0)?;
    let mut builder = EventLoopBuilder::<Action>::with_user_event();
    let mut events = builder.build();
    platform::configure_display();
    let window = WindowBuilder::new()
        .with_title("Frametape")
        .with_inner_size(LogicalSize::new(1400.0, 900.0))
        .build(&events)?;
    #[cfg(target_os = "linux")]
    platform::configure_window(window.gtk_window());
    let proxy = events.create_proxy();
    let base = server.url.split('?').next().unwrap().to_owned();
    let allowed = base.clone();
    let blob_origin = format!(
        "blob:{}",
        base.split('/').take(3).collect::<Vec<_>>().join("/")
    );
    let ipc_base = base.clone();
    let view=WebViewBuilder::new().with_url(&server.url)
        .with_initialization_script("window.frametapeNative={open:(kind)=>window.ipc.postMessage(JSON.stringify({action:kind})),leave:(value)=>window.ipc.postMessage(JSON.stringify({action:'leave',value}))};")
        .with_navigation_handler(move |url| url.starts_with(&allowed)||url=="about:srcdoc"||url=="about:blank"||url.starts_with(&blob_origin))
        .with_ipc_handler(move |request| {
            if !request.uri().to_string().starts_with(&ipc_base) { return; }
            if let Ok(value)=serde_json::from_str::<serde_json::Value>(request.body()) {
                let action=match value["action"].as_str() { Some("file")=>Action::OpenFile,Some("folder")=>Action::OpenFolder,Some("leave")=>Action::LeaveReady(value["value"].as_bool().unwrap_or(false)),_=>return };
                let _=proxy.send_event(action);
            }
        })
        .with_download_started_handler(|_,destination| {
            let name=destination.file_name().and_then(|x|x.to_str()).unwrap_or("annotated.ftape");
            if let Some(path)=rfd::FileDialog::new().set_title("Save recording copy").set_file_name(name).add_filter("Frametape",&["ftape"]).save_file() {
                if path.exists() { rfd::MessageDialog::new().set_title("Choose a new filename").set_description("Annotations save automatically to the open recording. Choose a new filename for the exported copy.").show(); return false; }
                *destination=path;true
            } else {false}
        });
    #[cfg(target_os = "linux")]
    let view = view.build_gtk(
        window
            .default_vbox()
            .ok_or("native window container unavailable")?,
    )?;
    #[cfg(not(target_os = "linux"))]
    let view = view.build(&window)?;
    #[cfg(target_os = "linux")]
    platform::configure_view(&view);
    let mut pending_leave = None;
    events.run_return(|event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(Action::LeaveReady(saved)) => {
                if pending_leave.is_some() && !saved {
                    let discard = rfd::MessageDialog::new()
                        .set_title("Unsaved annotations")
                        .set_description("Some annotations could not be saved. Discard them?")
                        .set_buttons(rfd::MessageButtons::YesNo)
                        .show()
                        == rfd::MessageDialogResult::Yes;
                    if discard
                        && view
                            .evaluate_script(
                                "window.frametapeDiscard?.(); window.frametapeNative.leave(true)",
                            )
                            .is_ok()
                    {
                        return;
                    }
                    pending_leave = None;
                    let _ = view.evaluate_script("window.frametapeCancelLeave?.()");
                    return;
                }
                match pending_leave.take() {
                    Some(Leave::Close) => *flow = ControlFlow::Exit,
                    Some(Leave::Open(path)) => {
                        let opened = server
                            .open(&path)
                            .map_err(|error| error.to_string())
                            .and_then(|url| view.load_url(&url).map_err(|error| error.to_string()));
                        if let Err(error) = opened {
                            let _ = view.evaluate_script("window.frametapeCancelLeave?.()");
                            rfd::MessageDialog::new()
                                .set_title("Cannot open recording")
                                .set_description(error)
                                .show();
                        }
                    }
                    _ => (),
                }
            }
            Event::UserEvent(action @ (Action::OpenFile | Action::OpenFolder)) => {
                if pending_leave.is_some() {
                    return;
                }
                let picker = rfd::FileDialog::new();
                let chosen = if matches!(action, Action::OpenFolder) {
                    picker.pick_folder()
                } else {
                    picker
                        .add_filter("Frametape recordings", &["ftape"])
                        .pick_file()
                };
                if let Some(path) = chosen {
                    Leave::Open(path).request(&mut pending_leave, &view);
                }
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                Leave::Close.request(&mut pending_leave, &view);
            }
            _ => (),
        }
    });
    drop(view);
    drop(window);
    drop(server);
    Ok(())
}
