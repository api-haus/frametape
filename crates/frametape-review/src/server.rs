use crate::{
    catalog::{self, Recordings},
    export,
    index::TapeIndex,
    preparation::{Job, Preparation, Prepared, Progress, workers},
};
use frametape::{Annotations, TapeReader};
use serde_json::{Value, json};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{
    Arc, RwLock,
    atomic::{AtomicBool, Ordering},
    mpsc,
};
use std::thread::JoinHandle;
use tiny_http::{Header, Method, Request, Response, ResponseBox, Server, StatusCode};

fn revision(path: &Path) -> io::Result<String> {
    export::cache_key(path)
}
pub(crate) fn apply_review_theme(html: &str) -> String {
    html.replace(
        "/* __REVIEW_THEME__ */",
        include_str!("../../../app/review-theme.css"),
    )
    .replace(
        "/* __REVIEW_PERFORMANCE__ */",
        include_str!("../../../app/review-performance.css"),
    )
}
fn script_json(value: &Value) -> String {
    value
        .to_string()
        .replace('<', "\\u003c")
        .replace('&', "\\u0026")
}
pub(crate) fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).unwrap()
}

pub(crate) fn reply(
    request: Request,
    status: u16,
    mime: &str,
    body: impl Into<Vec<u8>>,
) -> io::Result<()> {
    request.respond(Response::from_data(body).with_status_code(StatusCode(status))
        .with_header(header("Content-Type",mime)).with_header(header("Cache-Control","no-store"))
        .with_header(header("X-Content-Type-Options","nosniff"))
        .with_header(header("Referrer-Policy","no-referrer"))
        .with_header(header("Content-Security-Policy","default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'")))
}

fn json_reply(request: Request, value: &Value) -> io::Result<()> {
    reply(request, 200, "application/json", value.to_string())
}

fn file_reply(library: &Library, request: Request, path: &Path, mime: &str) -> io::Result<()> {
    let mut file = File::open(path)?;
    let length = file.metadata()?.len();
    let range = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_owned());
    let (start, end, status) = if let Some(range) = range {
        let parsed = range
            .strip_prefix("bytes=")
            .and_then(|r| r.split_once('-'))
            .and_then(|(s, e)| {
                let last = length.checked_sub(1)?;
                if s.is_empty() {
                    let suffix = e.parse::<u64>().ok()?;
                    return (suffix != 0).then_some((length.saturating_sub(suffix), last));
                }
                let start = s.parse::<u64>().ok()?;
                let end = if e.is_empty() {
                    last
                } else {
                    e.parse::<u64>().ok()?.min(last)
                };
                (start <= end).then_some((start, end))
            });
        let Some((start, end)) = parsed else {
            return request.respond(
                Response::from_string("invalid byte range")
                    .with_status_code(StatusCode(416))
                    .with_header(header("Content-Range", &format!("bytes */{length}"))),
            );
        };
        (start, end, 206)
    } else {
        (0, length.saturating_sub(1), 200)
    };
    file.seek(SeekFrom::Start(start))?;
    let count = if length == 0 { 0 } else { end - start + 1 };
    let mut headers = vec![
        header("Content-Type", mime),
        header("Accept-Ranges", "bytes"),
        header("Cache-Control", "private, no-store"),
        header("X-Content-Type-Options", "nosniff"),
    ];
    if status == 206 {
        headers.push(header(
            "Content-Range",
            &format!("bytes {start}-{end}/{length}"),
        ));
    }
    library.stream(
        request,
        Response::new(
            StatusCode(status),
            headers,
            file.take(count),
            Some(usize::try_from(count).map_err(io::Error::other)?),
            None,
        ),
    )
}

#[derive(Clone)]
pub(crate) struct Library {
    pub(crate) recordings: Arc<Recordings>,
    cache: PathBuf,
    preparation: Arc<Preparation>,
    streams: mpsc::SyncSender<(Request, ResponseBox)>,
}

impl Library {
    fn stream(
        &self,
        request: Request,
        response: Response<impl Read + Send + 'static>,
    ) -> io::Result<()> {
        match self.streams.try_send((request, response.boxed())) {
            Ok(()) => Ok(()),
            Err(
                mpsc::TrySendError::Full((request, _))
                | mpsc::TrySendError::Disconnected((request, _)),
            ) => reply(
                request,
                503,
                "text/plain",
                "Recording transfer queue is busy",
            ),
        }
    }

    fn prepare_index(&self, path: &Path, key: &str, wait: bool) -> io::Result<Progress<Prepared>> {
        let path = path.to_owned();
        let cache = self.cache.clone();
        let version = key.to_owned();
        self.preparation
            .get(version.clone(), Job::Index, wait, move || {
                export::check_revision(&path, &version)?;
                let index = TapeIndex::open(&path, &cache)?;
                export::check_revision(&path, &version)?;
                Ok(Prepared::Index(Arc::new(index)))
            })
    }

    fn prepare_media(
        &self,
        path: &Path,
        key: &str,
        indexed: Arc<TapeIndex>,
        compatible: bool,
        wait: bool,
    ) -> io::Result<Progress<Prepared>> {
        let path = path.to_owned();
        let cache = self.cache.clone();
        let expected = key.to_owned();
        self.preparation
            .get(key.to_owned(), Job::Media(compatible), wait, move || {
                crate::media::playback_with_frames(
                    &path,
                    &cache,
                    compatible,
                    Some((indexed.frames(), &expected)),
                )
                .map(Prepared::Media)
            })
    }

    /// Everything the first click needs. Blocks; shares its work with a click that arrives meanwhile.
    pub(crate) fn prewarm(&self, path: &Path) -> io::Result<()> {
        fn finish(
            mut step: impl FnMut() -> io::Result<Progress<Prepared>>,
        ) -> io::Result<Prepared> {
            loop {
                match step()? {
                    Progress::Ready(value) => return Ok(value),
                    Progress::Pending => (),
                    Progress::Busy => std::thread::sleep(std::time::Duration::from_secs(1)),
                }
            }
        }
        let key = revision(path)?;
        let Prepared::Index(index) = finish(|| self.prepare_index(path, &key, true))? else {
            unreachable!()
        };
        let media = finish(|| self.prepare_media(path, &key, index.clone(), false, true))?;
        if let Prepared::Media(Some(media)) = media
            && !media.universal
        {
            finish(|| self.prepare_media(path, &key, index.clone(), true, true))?;
        }
        Ok(())
    }
}

/// One review instance. Owns its listener and workers; dropping it drains the current request.
pub struct AppServer {
    pub url: String,
    library: Arc<RwLock<Library>>,
    origin: String,
    prefix: String,
    stop: Arc<AtomicBool>,
    server: Arc<Server>,
    workers: Vec<JoinHandle<()>>,
}

pub(crate) fn library(path: &Path, portal: bool) -> io::Result<Library> {
    let recordings = Arc::new(Recordings::open(path, portal)?);
    let cache_home = std::env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".cache")))
        .ok_or_else(|| io::Error::other("cache directory unavailable"))?;
    let cache = cache_home
        .join("frametape")
        .join(catalog::id(&recordings.root));
    fs::create_dir_all(&cache)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            cache_home.join("frametape"),
            fs::Permissions::from_mode(0o700),
        )?;
    }
    Ok(Library {
        recordings,
        cache,
        preparation: Arc::new(Preparation::new()?),
        streams: workers(
            "frametape-stream",
            8,
            8,
            |(request, response): (Request, ResponseBox)| {
                let _ = request.respond(response);
            },
        )?,
    })
}

fn selection_query(library: &Library) -> String {
    library
        .recordings
        .selected
        .as_ref()
        .map_or_else(String::new, |(id, _)| format!("?take={id}"))
}

impl AppServer {
    pub fn start(path: PathBuf, port: u16) -> io::Result<Self> {
        let initial = library(&path, false)?;
        let server = Arc::new(Server::http(("127.0.0.1", port)).map_err(io::Error::other)?);
        let address = server
            .server_addr()
            .to_ip()
            .ok_or_else(|| io::Error::other("missing bound address"))?;
        let origin = format!("http://{address}");
        let mut random = [0u8; 24];
        getrandom::fill(&mut random).map_err(|error| io::Error::other(error.to_string()))?;
        let token = random
            .iter()
            .map(|n| format!("{n:02x}"))
            .collect::<String>();
        let prefix = format!("/{token}/");
        let url = format!("{origin}{prefix}{}", selection_query(&initial));
        let shared = Arc::new(RwLock::new(initial));
        let stop = Arc::new(AtomicBool::new(false));
        let (listener, state, stopping, allowed_origin, route_prefix) = (
            server.clone(),
            shared.clone(),
            stop.clone(),
            origin.clone(),
            prefix.clone(),
        );
        // A paused player holds its video response open; seeks and panels need other workers.
        let workers = (0..4)
            .map(|_| {
                let (listener, state, stopping, allowed_origin, route_prefix) = (
                    listener.clone(),
                    state.clone(),
                    stopping.clone(),
                    allowed_origin.clone(),
                    route_prefix.clone(),
                );
                std::thread::spawn(move || {
                    for request in listener.incoming_requests() {
                        if stopping.load(Ordering::Relaxed) {
                            break;
                        }
                        let accepted = (|| -> io::Result<()> {
                            let host = request
                                .headers()
                                .iter()
                                .find(|h| h.field.equiv("Host"))
                                .map(|h| h.value.as_str());
                            if host != Some(address.to_string().as_str()) {
                                return reply(request, 403, "text/plain", "invalid host");
                            }
                            if request.method() == &Method::Post
                                && !request.headers().iter().any(|h| {
                                    h.field.equiv("Origin") && h.value.as_str() == allowed_origin
                                })
                            {
                                return reply(request, 403, "text/plain", "invalid origin");
                            }
                            let route = request
                                .url()
                                .split('?')
                                .next()
                                .unwrap_or("")
                                .strip_prefix(&route_prefix)
                                .map(str::to_owned);
                            let Some(route) = route else {
                                return reply(request, 404, "text/plain", "unknown session");
                            };
                            let library = state
                                .read()
                                .map_err(|_| io::Error::other("library state poisoned"))?
                                .clone();
                            handle(request, &route, &library)
                        })();
                        if let Err(error) = accepted {
                            eprintln!("app request: {error}");
                        }
                    }
                })
            })
            .collect();
        Ok(Self {
            url,
            library: shared,
            origin,
            prefix,
            stop,
            server,
            workers,
        })
    }
    pub fn open(&self, path: &Path) -> io::Result<String> {
        let next = library(path, false)?;
        let url = self.origin.clone() + &self.prefix + &selection_query(&next);
        *self
            .library
            .write()
            .map_err(|_| io::Error::other("library state poisoned"))? = next;
        Ok(url)
    }
}
impl Drop for AppServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        for _ in &self.workers {
            self.server.unblock();
        }
        for worker in self.workers.drain(..) {
            let _ = worker.join();
        }
    }
}

pub fn serve(path: PathBuf, port: u16, no_open: bool) -> io::Result<()> {
    let mut app = AppServer::start(path, port)?;
    println!("{}", app.url);
    if !no_open {
        #[cfg(target_os = "macos")]
        let mut opener = Command::new("open");
        #[cfg(windows)]
        let mut opener = {
            let mut command = Command::new("cmd");
            command.args(["/C", "start", ""]);
            command
        };
        #[cfg(all(not(windows), not(target_os = "macos")))]
        let mut opener = Command::new("xdg-open");
        opener
            .arg(&app.url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
    }
    for worker in app.workers.drain(..) {
        worker
            .join()
            .map_err(|_| io::Error::other("review server worker panicked"))?;
    }
    Ok(())
}

pub(crate) fn handle(mut request: Request, route: &str, library: &Library) -> io::Result<()> {
    if request.method() != &Method::Get && request.method() != &Method::Post {
        return reply(request, 405, "text/plain", "method not allowed");
    }
    if route.is_empty() {
        return reply(
            request,
            200,
            "text/html",
            apply_review_theme(include_str!("../../../app/catalog.html")),
        );
    }
    let asset = match route {
        "entry.js" => Some(include_str!("../../../app/entry.js")),
        "catalog.js" => Some(include_str!("../../../app/catalog.js")),
        "library.js" => Some(include_str!("../../../app/library.js")),
        "annotation-pointer.js" => Some(include_str!("../../../app/annotation-pointer.js")),
        "page-zoom.js" => Some(include_str!("../../../app/page-zoom.js")),
        "timeline-viewport.js" => Some(include_str!("../../../app/timeline-viewport.js")),
        "pane-workspace.js" => Some(include_str!("../../../app/pane-workspace.js")),
        "window-menu.js" => Some(include_str!("../../../app/window-menu.js")),
        "split-pane.js" => Some(include_str!("../../../app/split-pane.js")),
        "review-icons.js" => Some(include_str!("../../../app/review-icons.js")),
        "review-transform.js" => Some(include_str!("../../../app/review-transform.js")),
        "review-objects.js" => Some(include_str!("../../../app/review-objects.js")),
        "review-brush-size.js" => Some(include_str!("../../../app/review-brush-size.js")),
        "host.js" => Some(include_str!("../../../app/host.js")),
        "player.js" => Some(include_str!("../../../app/player.js")),
        "review-performance.js" => Some(include_str!("../../../app/review-performance.js")),
        "review-environment.js" => Some(include_str!("../../../app/review-environment.js")),
        "review-facts.js" => Some(include_str!("../../../app/review-facts.js")),
        "performance-data.js" => Some(include_str!("../../../app/performance-data.js")),
        "decoded-frames.js" => Some(include_str!("../../../app/decoded-frames.js")),
        "video-decoder.js" => Some(include_str!("../../../app/video-decoder.js")),
        "mp4-samples.js" => Some(include_str!("../../../app/mp4-samples.js")),
        _ => None,
    };
    if let Some(asset) = asset {
        return reply(request, 200, "text/javascript", asset);
    }
    if route == "catalog" {
        return match library.recordings.index() {
            Ok(rows) => json_reply(request, &json!(rows)),
            Err(error) => reply(request, 422, "text/plain", error.to_string()),
        };
    }
    let parts = route.split('/').collect::<Vec<_>>();
    if parts.len() < 2 {
        return reply(request, 404, "text/plain", "unknown route");
    }
    let path = match library.recordings.resolve(parts[1]) {
        Ok(Some(path)) => path,
        Ok(None) => {
            return reply(
                request,
                404,
                "text/plain",
                "recording not found; refresh catalog",
            );
        }
        Err(error) => return reply(request, 422, "text/plain", error.to_string()),
    };
    if parts[0] == "record" {
        return json_reply(request, &catalog::detail(parts[1], &path));
    }
    if matches!(
        parts[0],
        "review" | "take" | "media" | "video" | "events" | "frame" | "preview" | "frame-ready"
    ) {
        return prepared(request, library, &parts, path);
    }
    let cache = &library.cache;
    if parts[0] == "download" {
        return library.stream(
            request,
            Response::from_file(File::open(&path)?)
                .with_header(header("Content-Type", "application/x-frametape"))
                .with_header(header("Cache-Control", "private, no-store"))
                .with_header(header(
                    "Content-Disposition",
                    "attachment; filename=recording.ftape",
                )),
        );
    }
    if parts[0] == "copy" && request.method() == &Method::Post {
        let result = (|| -> io::Result<PathBuf> {
            let mut data = Vec::new();
            request
                .as_reader()
                .take(8 * 1024 * 1024 + 1)
                .read_to_end(&mut data)?;
            if data.len() > 8 * 1024 * 1024 {
                return Err(io::Error::other("annotation document exceeds8MiB"));
            }
            let data: Value = serde_json::from_slice(&data).map_err(io::Error::other)?;
            let annotations: Annotations =
                serde_json::from_value(data["annotations"].clone()).map_err(io::Error::other)?;
            let mut source = File::open(&path)?;
            if data["revision"].as_str()
                != Some(export::cache_key_metadata(&path, &source.metadata()?)?.as_str())
            {
                return Err(io::Error::other(
                    "Recording changed; reopen before exporting this draft",
                ));
            }
            let mut random = [0u8; 16];
            getrandom::fill(&mut random).map_err(|error| io::Error::other(error.to_string()))?;
            let name = random
                .iter()
                .map(|n| format!("{n:02x}"))
                .collect::<String>();
            let destination = cache.join(format!("copy-{name}.ftape"));
            let mut output = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&destination)?;
            io::copy(&mut source, &mut output)?;
            output.sync_all()?;
            drop(output);
            if let Err(error) = frametape::save_annotations(&destination, &annotations) {
                let _ = fs::remove_file(&destination);
                return Err(error);
            }
            Ok(destination)
        })();
        return match result {
            Ok(copy) => {
                let file = File::open(&copy)?;
                let response = request.respond(
                    Response::from_file(file)
                        .with_header(header("Content-Type", "application/x-frametape"))
                        .with_header(header("Cache-Control", "private, no-store")),
                );
                let _ = fs::remove_file(copy);
                response
            }
            Err(error) => reply(request, 422, "text/plain", error.to_string()),
        };
    }
    let result = (|| -> io::Result<(u16, String, Vec<u8>)> {
        let mut tape = TapeReader::open(&path)?;
        match parts[0] {
            "summary" => Ok((
                200,
                "application/json".into(),
                serde_json::to_vec(&json!({
                    "manifest":tape.manifest, "annotations":tape.annotations()?
                }))?,
            )),
            "annotations" if request.method() == &Method::Post => {
                let mut data = Vec::new();
                request
                    .as_reader()
                    .take(8 * 1024 * 1024 + 1)
                    .read_to_end(&mut data)?;
                if data.len() > 8 * 1024 * 1024 {
                    return Err(io::Error::other("annotation document exceeds 8 MiB"));
                }
                let data: Value = serde_json::from_slice(&data).map_err(io::Error::other)?;
                let annotations: Annotations = serde_json::from_value(data["annotations"].clone())
                    .map_err(io::Error::other)?;
                let mut stale = false;
                let saved = frametape::edit_annotations_with_metadata(&path, |_| {
                    if data["revision"].as_str() != Some(revision(&path)?.as_str()) {
                        stale = true;
                        return Err(io::Error::new(
                            io::ErrorKind::AlreadyExists,
                            "annotation revision changed",
                        ));
                    }
                    Ok(annotations)
                });
                if stale {
                    return Ok((
                        409,
                        "text/plain".into(),
                        b"Recording changed in another editor. Reload before saving.".to_vec(),
                    ));
                }
                let revision = export::cache_key_metadata(&path, &saved?)?;
                Ok((
                    200,
                    "application/json".into(),
                    serde_json::to_vec(&json!({"revision":revision})).map_err(io::Error::other)?,
                ))
            }
            _ => Ok((404, "text/plain".into(), b"unknown route".to_vec())),
        }
    })();
    match result {
        Ok((status, mime, body)) => reply(request, status, &mime, body),
        Err(error) => reply(request, 422, "text/plain", error.to_string()),
    }
}

fn prepared(request: Request, library: &Library, parts: &[&str], path: PathBuf) -> io::Result<()> {
    let wait = !request
        .headers()
        .iter()
        .any(|header| header.field.equiv("Prefer") && header.value.as_str() == "respond-async");
    let key = revision(&path)?;
    with_preparation(
        request,
        library.prepare_index(&path, &key, wait),
        |request, indexed| {
            let Prepared::Index(indexed) = indexed else {
                unreachable!()
            };
            if let Err(error) = export::check_revision(&path, &key) {
                return preparation_error(request, error);
            }
            match parts[0] {
                "review" | "take" => {
                    let mut tape = TapeReader::open(&path)?;
                    let marks = tape.annotations()?;
                    if let Err(error) = export::check_revision(&path, &key) {
                        return preparation_error(request, error);
                    }
                    let frames = indexed.frames();
                    if parts[0] == "take" {
                        return json_reply(
                            request,
                            &json!({"manifest":tape.manifest,"frames":frames,"annotations":marks,"revision":key}),
                        );
                    }
                    let data = json!({"stem":path.file_stem().unwrap().to_string_lossy(),"id":parts[1],"frames":frames.len(),"timeline":frames,"channels":tape.manifest.channels,"metadata":tape.manifest.metadata,"revision":key});
                    let template = apply_review_theme(include_str!("../../../app/annotator.html"));
                    let (before, rest) = template.split_once("__DATA__").unwrap();
                    let (middle, after) = rest.split_once("__MARKS__").unwrap();
                    let html = format!(
                        "{before}{}{middle}{}{after}",
                        script_json(&data),
                        script_json(&serde_json::to_value(marks).map_err(io::Error::other)?)
                    );
                    reply(request, 200, "text/html", html)
                }
                "events" => {
                    let ndjson = request.headers().iter().any(|header| {
                        header.field.equiv("Accept")
                            && header.value.as_str() == "application/x-ndjson"
                    });
                    let channels: Vec<_> = request
                        .url()
                        .split_once('?')
                        .into_iter()
                        .flat_map(|(_, query)| url::form_urlencoded::parse(query.as_bytes()))
                        .filter_map(|(key, value)| (key == "channel").then_some(value))
                        .collect();
                    let events = if !channels.is_empty() {
                        if parts.get(2).is_some() {
                            return reply(request, 400, "text/plain", "choose a frame or channels");
                        }
                        let ids: Vec<_> = channels.iter().map(AsRef::as_ref).collect();
                        indexed.channel_events(&ids, ndjson)
                    } else {
                        let frame = match parts.get(2).copied() {
                            None | Some("") => None,
                            Some(index) => match index.parse::<u64>() {
                                Ok(index) => Some(index),
                                Err(_) => {
                                    return reply(
                                        request,
                                        400,
                                        "text/plain",
                                        "invalid frame index",
                                    );
                                }
                            },
                        };
                        indexed.events(frame, ndjson)
                    };
                    let (stream, length) = match events {
                        Ok(stream) => stream,
                        Err(error) => return preparation_error(request, error),
                    };
                    library.stream(
                        request,
                        Response::new(
                            StatusCode(200),
                            vec![
                                header(
                                    "Content-Type",
                                    if ndjson {
                                        "application/x-ndjson"
                                    } else {
                                        "application/json"
                                    },
                                ),
                                header("Cache-Control", "no-store"),
                                header("X-Content-Type-Options", "nosniff"),
                            ],
                            stream,
                            Some(length),
                            None,
                        ),
                    )
                }
                "media" | "video" => {
                    let compatible = parts.get(2) == Some(&"1");
                    let result = library.prepare_media(&path, &key, indexed, compatible, wait);
                    with_preparation(request, result, |request, media| {
                        let Prepared::Media(media) = media else {
                            unreachable!()
                        };
                        let Some(media) = media else {
                            return reply(request, 404, "text/plain", "Recording has no video");
                        };
                        if parts[0] == "video" {
                            return file_reply(library, request, &media.path, &media.mime);
                        }
                        let mut descriptor = media.descriptor.clone();
                        descriptor["url"] =
                            json!(format!("video/{}/{}", parts[1], u8::from(compatible)));
                        json_reply(request, &descriptor)
                    })
                }
                _ => {
                    let frame = parts
                        .get(2)
                        .and_then(|index| index.parse::<u64>().ok())
                        .unwrap_or(0);
                    let cache = library.cache.clone();
                    let expected = key.clone();
                    let result = library
                        .preparation
                        .get(key, Job::Image(frame), wait, move || {
                            export::check_revision(&path, &expected)?;
                            let image =
                                export::image_with_frames(&path, frame, &cache, indexed.frames())?;
                            export::check_revision(&path, &expected)?;
                            Ok(Prepared::Image(image))
                        });
                    with_preparation(request, result, |request, image| {
                        let Prepared::Image(image) = image else {
                            unreachable!()
                        };
                        match image {
                            Some(_) if parts[0] == "frame-ready" => {
                                reply(request, 204, "text/plain", "")
                            }
                            Some(path) => file_reply(library, request, &path, "image/png"),
                            None => reply(
                                request,
                                404,
                                "text/plain",
                                "No captured image for this frame",
                            ),
                        }
                    })
                }
            }
        },
    )
}

fn with_preparation(
    request: Request,
    result: io::Result<Progress<Prepared>>,
    ready: impl FnOnce(Request, Prepared) -> io::Result<()>,
) -> io::Result<()> {
    match result {
        Ok(Progress::Ready(prepared)) => ready(request, prepared),
        Ok(Progress::Pending) => reply(request, 202, "text/plain", "Preparing recording"),
        Ok(Progress::Busy) => reply(
            request,
            503,
            "text/plain",
            "Recording preparation queue is busy",
        ),
        Err(error) => preparation_error(request, error),
    }
}

fn preparation_error(request: Request, error: io::Error) -> io::Result<()> {
    let status = if error.kind() == io::ErrorKind::Interrupted {
        409
    } else {
        422
    };
    reply(request, status, "text/plain", error.to_string())
}

pub use crate::portal::serve as serve_portal;
