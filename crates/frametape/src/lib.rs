//! Engine-independent recording bundles. Producers own channels; this crate owns storage.
pub mod annotations;
pub mod import;
pub mod playback;
pub use annotations::*;
#[cfg(not(target_arch = "wasm32"))]
pub use frametape_transfer as transfer;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use zip::{CompressionMethod, ZipArchive, ZipWriter, write::SimpleFileOptions};

pub type Result<T> = io::Result<T>;
const JSON_LIMIT: u64 = 64 * 1024 * 1024;

fn invalid(error: impl std::fmt::Display) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, error.to_string())
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Channel {
    pub id: String,
    /// e.g. input, profile, physics, video, state, custom.
    pub kind: String,
    /// Versioned schema URI or media type; payload interpretation belongs to its producer.
    pub schema: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Attachment {
    pub channel: String,
    pub path: String,
    pub media_type: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Manifest {
    pub format: String,
    pub version: u32,
    pub id: String,
    pub created_unix_ns: u64,
    pub metadata: Value,
    pub channels: Vec<Channel>,
    pub attachments: Vec<Attachment>,
    pub frame_count: u64,
    pub event_count: u64,
    pub duration_ns: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Frame {
    pub index: u64,
    /// Nanoseconds since the producer's declared monotonic recording epoch.
    pub timestamp_ns: u64,
    pub duration_ns: u64,
    /// Encoded picture index. None means no captured image; never infer equality.
    pub video_frame: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Event {
    /// None for independently sampled producers; resolve by timestamp against frame intervals.
    pub frame: Option<u64>,
    pub timestamp_ns: u64,
    pub channel: String,
    pub data: Value,
}

/// A recoverable directory journal, sealed into one ZIP on finish. Drop retains the journal.
pub struct TapeWriter {
    lock: File,
    directory: PathBuf,
    manifest: Manifest,
    frames: BufWriter<File>,
    events: BufWriter<File>,
    last_timestamp: Option<u64>,
    #[cfg(not(target_arch = "wasm32"))]
    transfer: Option<transfer::Transfer>,
}

impl TapeWriter {
    pub fn create(directory: impl AsRef<Path>, metadata: Value) -> Result<Self> {
        Self::create_journal(directory.as_ref(), metadata, None)
    }

    /// Create a capture journal and attach the configured LAN uploader.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn create_recording(directory: impl AsRef<Path>, mut metadata: Value) -> Result<Self> {
        if metadata.is_object()
            && metadata.get("device").is_none()
            && transfer::Client::configured().transpose().is_some()
        {
            let name = std::env::var("FRAMETAPE_DEVICE")
                .ok()
                .or_else(|| std::env::var("COMPUTERNAME").ok())
                .or_else(|| std::env::var("HOSTNAME").ok())
                .or_else(|| fs::read_to_string("/etc/hostname").ok());
            if let Some(name) = name.filter(|name| !name.trim().is_empty()) {
                metadata["device"] = Value::String(name.trim().to_owned());
            }
        }
        let mut writer = Self::create_journal(
            directory.as_ref(),
            metadata,
            Some(transfer::unique_recording_id()?),
        )?;
        writer.transfer = transfer::Transfer::start(&writer.manifest.id);
        for name in ["manifest.json", "frames.jsonl", "events.jsonl"] {
            writer.stream_member(name, &writer.directory.join(name));
        }
        Ok(writer)
    }

    fn create_journal(directory: &Path, metadata: Value, id: Option<String>) -> Result<Self> {
        if !metadata.is_object() {
            return Err(invalid("metadata must be a JSON object"));
        }
        let directory = directory.to_owned();
        fs::create_dir(&directory)?;
        let lock = File::create(directory.join(".lock"))?;
        lock.try_lock().map_err(invalid)?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(invalid)?;
        let created_unix_ns = u64::try_from(now.as_nanos()).map_err(invalid)?;
        let writer = Self {
            lock,
            frames: BufWriter::new(File::create(directory.join("frames.jsonl"))?),
            events: BufWriter::new(File::create(directory.join("events.jsonl"))?),
            manifest: Manifest {
                format: "frametape".into(),
                version: 1,
                id: id.unwrap_or_else(|| format!("{created_unix_ns:x}-{:x}", std::process::id())),
                created_unix_ns,
                metadata,
                channels: vec![],
                attachments: vec![],
                frame_count: 0,
                event_count: 0,
                duration_ns: 0,
            },
            directory,
            last_timestamp: None,
            #[cfg(not(target_arch = "wasm32"))]
            transfer: None,
        };
        writer.save_manifest()?;
        Ok(writer)
    }

    /// Follow a producer-owned file during capture. The sealed bundle is authoritative.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn stream_member(&self, name: &str, path: &Path) {
        if let Some(transfer) = &self.transfer {
            transfer.source(name, path);
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub fn upload_status(&self) -> Option<transfer::Status> {
        self.transfer.as_ref().map(transfer::Transfer::status)
    }

    pub fn directory(&self) -> &Path {
        &self.directory
    }
    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    pub fn register(&mut self, channel: Channel) -> Result<()> {
        if channel.id.is_empty() || channel.schema.is_empty() || channel.kind.is_empty() {
            return Err(invalid("channel id, kind and schema must be nonempty"));
        }
        if let Some(held) = self
            .manifest
            .channels
            .iter()
            .find(|held| held.id == channel.id)
        {
            return if held == &channel {
                Ok(())
            } else {
                Err(invalid("channel already registered with different schema"))
            };
        }
        self.manifest.channels.push(channel);
        self.save_manifest()
    }

    pub fn frame(&mut self, frame: &Frame) -> Result<()> {
        if frame.index != self.manifest.frame_count
            || self.last_timestamp.is_some_and(|t| frame.timestamp_ns < t)
        {
            return Err(invalid(
                "frame indices must be contiguous and timestamps nondecreasing",
            ));
        }
        let end = frame
            .timestamp_ns
            .checked_add(frame.duration_ns)
            .ok_or_else(|| invalid("frame time overflow"))?;
        json_line(&mut self.frames, frame)?;
        self.last_timestamp = Some(frame.timestamp_ns);
        self.manifest.frame_count += 1;
        self.manifest.duration_ns = self.manifest.duration_ns.max(end);
        Ok(())
    }

    pub fn event(&mut self, event: &Event) -> Result<()> {
        if !self.manifest.channels.iter().any(|c| c.id == event.channel) {
            return Err(invalid(format!("unregistered channel {}", event.channel)));
        }
        json_line(&mut self.events, event)?;
        self.manifest.event_count += 1;
        Ok(())
    }

    /// Copies an original payload, preserving producer-owned encodings.
    pub fn attach(
        &mut self,
        channel: &str,
        name: &str,
        source: impl AsRef<Path>,
        media_type: &str,
    ) -> Result<()> {
        if !self.manifest.channels.iter().any(|c| c.id == channel) {
            return Err(invalid(format!("unregistered channel {channel}")));
        }
        let path = format!("attachments/{name}");
        safe_name(&path)?;
        if self.manifest.attachments.iter().any(|a| a.path == path) {
            return Err(invalid("duplicate attachment"));
        }
        let target = self.directory.join(&path);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)?;
        let bytes = io::copy(&mut File::open(source)?, &mut out)?;
        out.sync_all()?;
        self.manifest.attachments.push(Attachment {
            channel: channel.into(),
            path,
            media_type: media_type.into(),
            bytes,
        });
        self.save_manifest()
    }

    pub fn checkpoint(&mut self) -> Result<()> {
        self.frames.flush()?;
        self.events.flush()?;
        self.frames.get_ref().sync_data()?;
        self.events.get_ref().sync_data()?;
        self.save_manifest()
    }

    fn save_manifest(&self) -> Result<()> {
        atomic_json(&self.directory.join("manifest.json"), &self.manifest)
    }

    pub fn finish(mut self, output: impl AsRef<Path>) -> Result<PathBuf> {
        self.checkpoint()?;
        for line in BufReader::new(File::open(self.directory.join("events.jsonl"))?).lines() {
            let event: Event = serde_json::from_str(&line?).map_err(invalid)?;
            if event.frame.is_some_and(|f| f >= self.manifest.frame_count) {
                return Err(invalid("event references missing source frame"));
            }
        }
        let mut members = vec![
            "manifest.json".to_owned(),
            "frames.jsonl".into(),
            "events.jsonl".into(),
        ];
        if self.directory.join("annotations.json").exists() {
            members.push("annotations.json".into());
        }
        members.extend(self.manifest.attachments.iter().map(|a| a.path.clone()));
        seal(&self.directory, &members, output.as_ref())?;
        let directory = self.directory.clone();
        let Self {
            lock,
            frames,
            events,
            #[cfg(not(target_arch = "wasm32"))]
            transfer,
            ..
        } = self;
        #[cfg(not(target_arch = "wasm32"))]
        if let Some(transfer) = transfer {
            transfer.finish(output.as_ref());
        }
        drop(frames);
        drop(events);
        let mut folders = std::collections::BTreeSet::new();
        for name in members {
            let path = directory.join(name);
            fs::remove_file(&path)?;
            let mut parent = path.parent();
            while let Some(path) = parent.filter(|p| *p != directory.as_path()) {
                folders.insert(path.to_owned());
                parent = path.parent();
            }
        }
        for folder in folders.iter().rev() {
            fs::remove_dir(folder)?;
        }
        drop(lock);
        fs::remove_file(directory.join(".lock"))?;
        // Unknown files belong to the producer; never discard them during journal cleanup.
        match fs::remove_dir(&directory) {
            Ok(()) => (),
            Err(e) if e.kind() == io::ErrorKind::DirectoryNotEmpty => (),
            Err(e) => return Err(e),
        }
        Ok(output.as_ref().to_owned())
    }
}

fn json_line(writer: &mut impl Write, value: &impl Serialize) -> Result<()> {
    serde_json::to_writer(&mut *writer, value).map_err(invalid)?;
    writer.write_all(b"\n")
}

pub fn atomic_json(path: &Path, value: &impl Serialize) -> Result<()> {
    let temp = path.with_extension("json.writing");
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)?;
    let result = (|| {
        match fs::metadata(path) {
            Ok(metadata) => file.set_permissions(metadata.permissions())?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(error) => return Err(error),
        }
        let mut writer = BufWriter::new(&mut file);
        serde_json::to_writer_pretty(&mut writer, value).map_err(invalid)?;
        writer.write_all(b"\n")?;
        writer.flush()?;
        drop(writer);
        file.sync_all()?;
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

fn safe_name(name: &str) -> Result<()> {
    if name.is_empty()
        || name.contains(['\\', ':', '\0'])
        || name.starts_with('/')
        || name
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
        || Path::new(name)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(invalid(format!("unsafe archive member {name:?}")));
    }
    Ok(())
}

fn options(name: &str, size: u64) -> SimpleFileOptions {
    let method = if name.ends_with(".json") || name.ends_with(".jsonl") {
        CompressionMethod::Deflated
    } else {
        CompressionMethod::Stored
    };
    SimpleFileOptions::default()
        .compression_method(method)
        .large_file(size > u32::MAX as u64)
}

/// Seal a received journal with the same bundle representation as a local take.
pub fn seal_journal(directory: &Path, members: &[String], output: &Path) -> Result<()> {
    seal(directory, members, output)
}

fn seal(directory: &Path, members: &[String], output: &Path) -> Result<()> {
    let temp = output.with_extension("ftape.writing");
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(&temp)?;
    let result = (|| {
        let mut zip = ZipWriter::new(file);
        for name in members {
            safe_name(name)?;
            let path = directory.join(name);
            if !fs::symlink_metadata(&path)?.is_file() {
                return Err(invalid("attachment is not a regular file"));
            }
            let mut input = File::open(path)?;
            zip.start_file(name, options(name, input.metadata()?.len()))
                .map_err(invalid)?;
            io::copy(&mut input, &mut zip)?;
        }
        zip.finish().map_err(invalid)?.sync_all()?;
        // Hard-link publication is atomic and refuses to replace an existing take.
        fs::hard_link(&temp, output)?;
        fs::remove_file(&temp)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

pub struct TapeReader {
    archive: ZipArchive<File>,
    pub manifest: Manifest,
}

impl TapeReader {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let mut archive = ZipArchive::new(File::open(path)?).map_err(invalid)?;
        let mut names = HashSet::new();
        for i in 0..archive.len() {
            let member = archive.by_index(i).map_err(invalid)?;
            safe_name(member.name())?;
            if member.is_symlink() || !names.insert(member.name().to_owned()) {
                return Err(invalid("symlink or duplicate archive member"));
            }
        }
        let manifest = {
            let member = archive.by_name("manifest.json").map_err(invalid)?;
            if member.size() > JSON_LIMIT {
                return Err(invalid("manifest exceeds size limit"));
            }
            serde_json::from_reader::<_, Manifest>(member.take(JSON_LIMIT + 1)).map_err(invalid)?
        };
        validate_manifest(&manifest)?;
        for attachment in &manifest.attachments {
            let member = archive.by_name(&attachment.path).map_err(invalid)?;
            if member.size() != attachment.bytes {
                return Err(invalid("attachment size mismatch"));
            }
        }
        for name in ["frames.jsonl", "events.jsonl"] {
            archive.by_name(name).map_err(invalid)?;
        }
        Ok(Self { archive, manifest })
    }

    pub fn members(&self) -> Vec<String> {
        self.archive.file_names().map(str::to_owned).collect()
    }

    pub fn member_fingerprint(&mut self, name: &str) -> Result<(u32, u64)> {
        let member = self.archive.by_name(name).map_err(invalid)?;
        Ok((member.crc32(), member.size()))
    }

    pub fn read(&mut self, name: &str, limit: u64) -> Result<Vec<u8>> {
        let mut member = self.archive.by_name(name).map_err(invalid)?;
        if member.size() > limit {
            return Err(invalid(format!("{name} exceeds {limit} byte limit")));
        }
        let mut data = Vec::new();
        member.by_ref().take(limit + 1).read_to_end(&mut data)?;
        if data.len() as u64 > limit {
            return Err(invalid("expanded member exceeds limit"));
        }
        Ok(data)
    }

    pub fn extract(&mut self, name: &str, output: &Path) -> Result<()> {
        safe_name(name)?;
        if output.exists() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "extraction output exists",
            ));
        }
        let mut member = self.archive.by_name(name).map_err(invalid)?;
        let mut temp = output.as_os_str().to_owned();
        temp.push(".extracting");
        let temp = PathBuf::from(temp);
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        let copied = (|| {
            let bytes = io::copy(&mut member, &mut file)?;
            if bytes != member.size() {
                return Err(invalid("truncated attachment"));
            }
            file.sync_all()
        })();
        drop(file);
        let result = copied.and_then(|_| fs::hard_link(&temp, output));
        let removed = fs::remove_file(temp);
        result.and(removed)
    }

    pub fn frames(&mut self) -> Result<Vec<Frame>> {
        let mut frames = self.frame_samples()?;
        self.visit_events(|event| {
            apply_video_mapping(&mut frames, &event)?;
            Ok(())
        })?;
        Ok(frames)
    }

    /// Reads the recorded frame samples before applying any `video.frame` events.
    pub fn frame_samples(&mut self) -> Result<Vec<Frame>> {
        let frames = self.lines("frames.jsonl")?;
        validate_timeline(&self.manifest, &frames)?;
        Ok(frames)
    }

    pub fn events(&mut self) -> Result<Vec<Event>> {
        if self
            .archive
            .by_name("events.jsonl")
            .map_err(invalid)?
            .size()
            > 256 * 1024 * 1024
        {
            return Err(invalid(
                "event stream exceeds in-memory limit; use visit_events",
            ));
        }
        let mut events = Vec::new();
        self.visit_events(|event| {
            events.push(event);
            Ok(())
        })?;
        Ok(events)
    }

    /// Visits long event streams without retaining unrelated channel payloads.
    pub fn visit_events(&mut self, mut visit: impl FnMut(Event) -> Result<()>) -> Result<()> {
        self.visit_event_lines(|line, manifest| {
            let event = serde_json::from_slice(line).map_err(invalid)?;
            validate_event(manifest, &event)?;
            visit(event)
        })
    }

    /// Streams original JSONL records, checking sizes and count. The visitor validates each event.
    pub fn visit_event_lines(
        &mut self,
        mut visit: impl FnMut(&[u8], &Manifest) -> Result<()>,
    ) -> Result<()> {
        let member = self.archive.by_name("events.jsonl").map_err(invalid)?;
        let mut reader = BufReader::new(member);
        let mut count = 0;
        let mut line = Vec::new();
        loop {
            line.clear();
            let bytes = reader
                .by_ref()
                .take(JSON_LIMIT + 1)
                .read_until(b'\n', &mut line)?;
            if bytes == 0 {
                break;
            }
            if bytes as u64 > JSON_LIMIT {
                return Err(invalid("event record exceeds size limit"));
            }
            visit(&line, &self.manifest)?;
            count += 1;
        }
        if count != self.manifest.event_count {
            return Err(invalid("event count differs from manifest"));
        }
        Ok(())
    }

    pub fn lines<T: serde::de::DeserializeOwned>(&mut self, name: &str) -> Result<Vec<T>> {
        let bytes = self.read(name, 256 * 1024 * 1024)?;
        BufReader::new(bytes.as_slice())
            .lines()
            .map(|line| serde_json::from_str(&line?).map_err(invalid))
            .collect()
    }

    pub fn annotations(&mut self) -> Result<Annotations> {
        if !self.archive.file_names().any(|n| n == "annotations.json") {
            return Ok(Annotations::default());
        }
        let annotations = Annotations::parse(
            std::str::from_utf8(&self.read("annotations.json", JSON_LIMIT)?).map_err(invalid)?,
        )
        .map_err(invalid)?;
        validate_annotations(&annotations, self.manifest.frame_count)?;
        Ok(annotations)
    }
}

/// Replaces annotations inside the single bundle; original remains intact on write failure.
pub fn save_annotations(path: &Path, annotations: &Annotations) -> Result<()> {
    edit_annotations(path, |_| Ok(annotations.clone()))
}

/// Locks before reading the canonical document, so callers can reject stale edits atomically.
pub fn edit_annotations(
    path: &Path,
    edit: impl FnOnce(Annotations) -> Result<Annotations>,
) -> Result<()> {
    edit_annotations_with_metadata(path, edit).map(drop)
}

/// Returns the metadata of the committed archive for callers tracking its revision.
pub fn edit_annotations_with_metadata(
    path: &Path,
    edit: impl FnOnce(Annotations) -> Result<Annotations>,
) -> Result<fs::Metadata> {
    let canonical = fs::canonicalize(path)?;
    let path = canonical.as_path();
    let mut lock_path = path.as_os_str().to_owned();
    lock_path.push(".annotations.lock");
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(PathBuf::from(lock_path))?;
    lock.lock()?;
    let mut source = TapeReader::open(path)?;
    let annotations = edit(source.annotations()?)?;
    annotations.validate().map_err(invalid)?;
    let frames = source.manifest.frame_count;
    if annotations.version != 2
        || annotations
            .containers
            .iter()
            .any(|c| c.start_frame > c.end_frame || c.end_frame >= frames)
    {
        return Err(invalid("annotation frame range/version invalid"));
    }
    let temp = path.with_extension("ftape.annotating");
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(&temp)?;
    let result = (|| {
        file.set_permissions(fs::metadata(path)?.permissions())?;
        let mut target = ZipWriter::new(file);
        for i in 0..source.archive.len() {
            let member = source.archive.by_index(i).map_err(invalid)?;
            if member.name() != "annotations.json" {
                target.raw_copy_file(member).map_err(invalid)?;
            }
        }
        target
            .start_file("annotations.json", options("annotations.json", 0))
            .map_err(invalid)?;
        serde_json::to_writer(&mut target, &annotations).map_err(invalid)?;
        target.finish().map_err(invalid)?.sync_all()?;
        let metadata = fs::metadata(&temp)?;
        fs::rename(&temp, path)?;
        Ok(metadata)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

/// Finds the sampled image interval containing an independent channel event.
pub fn frame_at(frames: &[Frame], timestamp_ns: u64) -> Option<&Frame> {
    let index = frames
        .partition_point(|f| f.timestamp_ns <= timestamp_ns)
        .checked_sub(1)?;
    let frame = &frames[index];
    (timestamp_ns < frame.timestamp_ns.saturating_add(frame.duration_ns)).then_some(frame)
}

/// Validate format and channel contracts without assuming a filesystem or ZIP implementation.
pub fn validate_manifest(manifest: &Manifest) -> Result<()> {
    if manifest.format != "frametape" || manifest.version != 1 {
        return Err(invalid("unsupported recording format/version"));
    }
    if !manifest.metadata.is_object() || manifest.id.is_empty() {
        return Err(invalid("invalid recording metadata/id"));
    }
    let mut channels = HashSet::new();
    for channel in &manifest.channels {
        if channel.id.is_empty()
            || channel.kind.is_empty()
            || channel.schema.is_empty()
            || !channels.insert(&channel.id)
        {
            return Err(invalid("invalid/duplicate channel"));
        }
    }
    for attachment in &manifest.attachments {
        safe_name(&attachment.path)?;
        if !channels.contains(&attachment.channel) {
            return Err(invalid("attachment names missing channel"));
        }
    }
    Ok(())
}

pub fn validate_timeline(manifest: &Manifest, frames: &[Frame]) -> Result<()> {
    if frames.len() as u64 != manifest.frame_count {
        return Err(invalid("frame count differs from manifest"));
    }
    let mut last = 0;
    for (i, frame) in frames.iter().enumerate() {
        if frame.index != i as u64
            || (i > 0 && frame.timestamp_ns < last)
            || frame
                .timestamp_ns
                .checked_add(frame.duration_ns)
                .is_none_or(|end| end > manifest.duration_ns)
        {
            return Err(invalid("invalid frame timeline"));
        }
        last = frame.timestamp_ns;
    }
    Ok(())
}

pub fn validate_event(manifest: &Manifest, event: &Event) -> Result<()> {
    validate_event_reference(manifest, event.frame, &event.channel)
}

pub fn validate_event_reference(
    manifest: &Manifest,
    frame: Option<u64>,
    channel: &str,
) -> Result<()> {
    if frame.is_some_and(|f| f >= manifest.frame_count)
        || !manifest.channels.iter().any(|c| c.id == channel)
    {
        return Err(invalid("event references missing channel/frame"));
    }
    Ok(())
}

pub fn apply_video_mapping(frames: &mut [Frame], event: &Event) -> Result<()> {
    if event.channel == "video.frame" {
        let index = event.data["source_frame"]
            .as_u64()
            .or(event.frame)
            .ok_or_else(|| invalid("video mapping lacks source frame"))?;
        let index = usize::try_from(index).map_err(invalid)?;
        let frame = frames
            .get_mut(index)
            .ok_or_else(|| invalid("video mapping references missing source frame"))?;
        frame.video_frame = if event.data["status"] == "captured" {
            Some(
                event.data["video_frame"]
                    .as_u64()
                    .ok_or_else(|| invalid("captured mapping lacks picture index"))?,
            )
        } else {
            None
        };
    }
    Ok(())
}

pub fn validate_annotations(annotations: &Annotations, frame_count: u64) -> Result<()> {
    annotations.validate().map_err(invalid)?;
    if annotations
        .containers
        .iter()
        .any(|container| container.end_frame >= frame_count)
    {
        return Err(invalid("annotation references missing source frame"));
    }
    Ok(())
}
