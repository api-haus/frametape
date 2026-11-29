//! Immutable review index: one scan maps pictures and locates original event bytes.
use flate2::{Compression, read::ZlibDecoder, write::ZlibEncoder};
use frametape::{
    Event, Frame, TapeReader, apply_video_mapping, frame_at, validate_event_reference,
};
use serde::{Deserialize, Serialize, de::IgnoredAny};
use std::borrow::Cow;
use std::collections::{BTreeMap, hash_map::DefaultHasher};
use std::fs::{self, File, OpenOptions};
use std::hash::{Hash, Hasher};
use std::io::{self, BufReader, BufWriter, Cursor, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

const BLOCK_BYTES: usize = 1024 * 1024;

#[derive(Deserialize)]
struct EventHeader<'a> {
    frame: Option<u64>,
    timestamp_ns: u64,
    #[serde(borrow)]
    channel: Cow<'a, str>,
    #[serde(rename = "data")]
    _data: IgnoredAny,
}

#[derive(Deserialize, Serialize)]
struct Block {
    offset: u64,
    compressed: u32,
    original: u32,
}

#[derive(Deserialize, Serialize)]
struct EventSpan {
    block: u32,
    start: u32,
    length: u32,
}

#[derive(Default, Deserialize, Serialize)]
struct Contents {
    frames: Vec<Frame>,
    blocks: Vec<Block>,
    events: Vec<EventSpan>,
    by_frame: Vec<Vec<usize>>,
    by_channel: BTreeMap<String, Vec<usize>>,
    total_bytes: u64,
    ends_with_newline: bool,
}

pub(crate) struct TapeIndex {
    contents: Contents,
    events: Option<PathBuf>,
}

impl TapeIndex {
    pub(crate) fn open(path: &Path, cache: &Path) -> io::Result<Self> {
        let mut tape = TapeReader::open(path)?;
        let mut key = DefaultHasher::new();
        path.hash(&mut key);
        tape.manifest.frame_count.hash(&mut key);
        tape.manifest.event_count.hash(&mut key);
        tape.member_fingerprint("frames.jsonl")?.hash(&mut key);
        tape.member_fingerprint("events.jsonl")?.hash(&mut key);
        let folder = cache.join(format!("review-index-v3-{:016x}", key.finish()));
        match Self::load_or_build(&mut tape, &folder) {
            Ok(index) => Ok(index),
            Err(error) if error.kind() == io::ErrorKind::InvalidData => Err(error),
            Err(error) => {
                eprintln!("review event cache unavailable: {error}");
                let frames = scan(&mut tape, |_, _, _| Ok(()))?;
                Ok(Self {
                    contents: Contents {
                        frames,
                        ..Contents::default()
                    },
                    events: None,
                })
            }
        }
    }

    fn load_or_build(tape: &mut TapeReader, folder: &Path) -> io::Result<Self> {
        fs::create_dir_all(folder)?;
        let lock = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(folder.join("lock"))?;
        lock.lock()?;
        let snapshot = folder.join("index.json");
        let events = folder.join("events.zlib");
        if let Ok(snapshot) = File::open(&snapshot)
            && let Ok(contents) = serde_json::from_reader::<_, Contents>(BufReader::new(snapshot))
            && let Ok(stat) = fs::metadata(&events)
            && contents.frames.len() as u64 == tape.manifest.frame_count
            && contents.by_frame.len() == contents.frames.len()
            && contents.events.len() as u64 == tape.manifest.event_count
            && contents
                .blocks
                .last()
                .map_or(0, |block| block.offset + u64::from(block.compressed))
                == stat.len()
        {
            return Ok(Self {
                contents,
                events: Some(events),
            });
        }
        let temporary = folder.join("events.writing");
        let interrupted_snapshot = snapshot.with_extension("json.writing");
        if interrupted_snapshot.exists() {
            fs::remove_file(interrupted_snapshot)?;
        }
        let result = (|| {
            let mut writer = BufWriter::new(File::create(&temporary)?);
            let contents = build(tape, &mut writer)?;
            writer.flush()?;
            writer.get_ref().sync_all()?;
            drop(writer);
            fs::rename(&temporary, &events)?;
            frametape::atomic_json(&snapshot, &contents)?;
            Ok(Self {
                contents,
                events: Some(events),
            })
        })();
        if result.is_err() {
            let _ = fs::remove_file(temporary);
        }
        result
    }

    pub(crate) fn frames(&self) -> &[Frame] {
        &self.contents.frames
    }

    pub(crate) fn events(
        self: Arc<Self>,
        frame: Option<u64>,
        ndjson: bool,
    ) -> io::Result<(EventStream, usize)> {
        let selection = match frame {
            Some(frame) => EventSelection::Frame(usize::try_from(frame).unwrap_or(usize::MAX)),
            None => EventSelection::All,
        };
        self.event_stream(selection, ndjson)
    }

    pub(crate) fn channel_events(
        self: Arc<Self>,
        channels: &[&str],
        ndjson: bool,
    ) -> io::Result<(EventStream, usize)> {
        let mut entries: Vec<_> = channels
            .iter()
            .filter_map(|channel| self.contents.by_channel.get(*channel))
            .flatten()
            .copied()
            .collect();
        entries.sort_unstable();
        entries.dedup();
        self.event_stream(EventSelection::Channels(entries), ndjson)
    }

    fn event_stream(
        self: Arc<Self>,
        selection: EventSelection,
        ndjson: bool,
    ) -> io::Result<(EventStream, usize)> {
        let contents = &self.contents;
        let (count, bytes, last) = if let Some(entries) = selection.entries(contents) {
            let mut bytes = 0_u64;
            for &event in entries {
                bytes += u64::from(contents.events.get(event).ok_or_else(bad_index)?.length);
            }
            (entries.len(), bytes, entries.last().copied())
        } else {
            (
                contents.events.len(),
                contents.total_bytes,
                contents.events.len().checked_sub(1),
            )
        };
        let length = if ndjson {
            bytes
                + u64::from(
                    last.is_some_and(|last| last + 1 == contents.events.len())
                        && !contents.ends_with_newline,
                )
        } else {
            bytes + count.saturating_sub(1) as u64 + 2
        };
        let path = self.events.as_ref().ok_or_else(|| {
            io::Error::other(
                "Frame events are unavailable because the review cache could not be written",
            )
        })?;
        let file = BufReader::new(File::open(path)?);
        Ok((
            EventStream {
                index: self,
                file,
                selection,
                ndjson,
                next: 0,
                finished: false,
                block: None,
                decoded: Vec::new(),
                pending: Cursor::new(if ndjson { Vec::new() } else { vec![b'['] }),
            },
            usize::try_from(length).map_err(io::Error::other)?,
        ))
    }
}

fn scan(
    tape: &mut TapeReader,
    mut visit: impl FnMut(&[Frame], &[u8], EventHeader<'_>) -> io::Result<()>,
) -> io::Result<Vec<Frame>> {
    let mut frames = tape.frame_samples()?;
    tape.visit_event_lines(|line, manifest| {
        let invalid = |error| io::Error::new(io::ErrorKind::InvalidData, error);
        let header: EventHeader = serde_json::from_slice(line).map_err(invalid)?;
        validate_event_reference(manifest, header.frame, &header.channel)?;
        if header.channel == "video.frame" {
            let mapping: Event = serde_json::from_slice(line).map_err(invalid)?;
            apply_video_mapping(&mut frames, &mapping)?;
        }
        visit(&frames, line, header)
    })?;
    Ok(frames)
}

fn build(tape: &mut TapeReader, output: &mut impl Write) -> io::Result<Contents> {
    let mut contents = Contents::default();
    let mut block = Vec::with_capacity(BLOCK_BYTES);
    let mut offset = 0;
    let frames = scan(tape, |frames, line, header| {
        if contents.by_frame.is_empty() {
            contents.by_frame.resize_with(frames.len(), Vec::new);
        }
        if !block.is_empty() && block.len() + line.len() > BLOCK_BYTES {
            append_block(output, &mut contents.blocks, &mut block, &mut offset)?;
        }
        if let Some(frame) = header
            .frame
            .or_else(|| frame_at(frames, header.timestamp_ns).map(|frame| frame.index))
        {
            contents.by_frame[frame as usize].push(contents.events.len());
        }
        let event = contents.events.len();
        if let Some(entries) = contents.by_channel.get_mut(header.channel.as_ref()) {
            entries.push(event);
        } else {
            contents
                .by_channel
                .insert(header.channel.into_owned(), vec![event]);
        }
        contents.events.push(EventSpan {
            block: u32::try_from(contents.blocks.len()).map_err(io::Error::other)?,
            start: block.len() as u32,
            length: line.len() as u32,
        });
        contents.total_bytes += line.len() as u64;
        contents.ends_with_newline = line.ends_with(b"\n");
        block.extend_from_slice(line);
        Ok(())
    })?;
    if !block.is_empty() {
        append_block(output, &mut contents.blocks, &mut block, &mut offset)?;
    }
    contents.by_frame.resize_with(frames.len(), Vec::new);
    contents.frames = frames;
    Ok(contents)
}

fn append_block(
    output: &mut impl Write,
    blocks: &mut Vec<Block>,
    block: &mut Vec<u8>,
    offset: &mut u64,
) -> io::Result<()> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(block)?;
    let compressed = encoder.finish()?;
    output.write_all(&compressed)?;
    blocks.push(Block {
        offset: *offset,
        compressed: compressed.len() as u32,
        original: block.len() as u32,
    });
    *offset += compressed.len() as u64;
    block.clear();
    Ok(())
}

enum EventSelection {
    All,
    Frame(usize),
    Channels(Vec<usize>),
}

impl EventSelection {
    fn entries<'a>(&'a self, contents: &'a Contents) -> Option<&'a [usize]> {
        match self {
            Self::All => None,
            Self::Frame(frame) => Some(
                contents
                    .by_frame
                    .get(*frame)
                    .map(Vec::as_slice)
                    .unwrap_or_default(),
            ),
            Self::Channels(entries) => Some(entries),
        }
    }
}

pub(crate) struct EventStream {
    index: Arc<TapeIndex>,
    file: BufReader<File>,
    selection: EventSelection,
    ndjson: bool,
    next: usize,
    finished: bool,
    block: Option<u32>,
    decoded: Vec<u8>,
    pending: Cursor<Vec<u8>>,
}

impl Read for EventStream {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        if output.is_empty() {
            return Ok(0);
        }
        if self.pending.position() as usize == self.pending.get_ref().len() && !self.finished {
            self.fill()?;
        }
        self.pending.read(output)
    }
}

impl EventStream {
    fn fill(&mut self) -> io::Result<()> {
        self.pending.set_position(0);
        let pending = self.pending.get_mut();
        pending.clear();
        let contents = &self.index.contents;
        let event = match self.selection.entries(contents) {
            Some(entries) => entries.get(self.next).copied(),
            None => (self.next < contents.events.len()).then_some(self.next),
        };
        let Some(event) = event else {
            self.finished = true;
            if !self.ndjson {
                pending.push(b']');
            }
            return Ok(());
        };
        let span = contents.events.get(event).ok_or_else(bad_index)?;
        if self.block != Some(span.block) {
            let block = contents
                .blocks
                .get(span.block as usize)
                .ok_or_else(bad_index)?;
            self.file.seek(SeekFrom::Start(block.offset))?;
            self.decoded.clear();
            ZlibDecoder::new((&mut self.file).take(u64::from(block.compressed)))
                .take(u64::from(block.original) + 1)
                .read_to_end(&mut self.decoded)?;
            if self.decoded.len() != block.original as usize {
                return Err(io::Error::other("review event block is incomplete"));
            }
            self.block = Some(span.block);
        }
        if !self.ndjson && self.next != 0 {
            pending.push(b',');
        }
        let start = span.start as usize;
        let event = self
            .decoded
            .get(start..start + span.length as usize)
            .ok_or_else(|| io::Error::other("review event is outside its block"))?;
        pending.extend_from_slice(event);
        if self.ndjson && !event.ends_with(b"\n") {
            pending.push(b'\n');
        }
        self.next += 1;
        Ok(())
    }
}

fn bad_index() -> io::Error {
    io::Error::other("invalid cached review event index")
}

#[cfg(test)]
mod tests {
    use super::*;
    use frametape::{Channel, TapeWriter};
    use serde_json::{Value, json};

    #[test]
    fn streams_original_events_and_recovers_an_interrupted_index() {
        let mut tag = [0; 8];
        getrandom::fill(&mut tag).unwrap();
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../.agents/scratch/review-index-test")
            .join(format!("{:016x}", u64::from_le_bytes(tag)));
        fs::create_dir_all(&root).unwrap();
        let bundle = root.join("sample.ftape");
        let mut writer = TapeWriter::create(root.join("journal"), json!({})).unwrap();
        for id in ["sample", "video.frame"] {
            writer
                .register(Channel {
                    id: id.into(),
                    kind: "custom".into(),
                    schema: "test.v1".into(),
                })
                .unwrap();
        }
        for index in 0..2 {
            writer
                .frame(&Frame {
                    index,
                    timestamp_ns: index * 20,
                    duration_ns: 10,
                    video_frame: Some(index),
                })
                .unwrap();
        }
        let large = json!({"native": "x".repeat(600 * 1024)});
        let inputs = [
            Event {
                frame: None,
                timestamp_ns: 25,
                channel: "sample".into(),
                data: large.clone(),
            },
            Event {
                frame: Some(0),
                timestamp_ns: 0,
                channel: "video.frame".into(),
                data: json!({"status":"missing"}),
            },
            Event {
                frame: Some(0),
                timestamp_ns: 25,
                channel: "sample".into(),
                data: large,
            },
            Event {
                frame: None,
                timestamp_ns: 15,
                channel: "sample".into(),
                data: json!(null),
            },
        ];
        for event in &inputs {
            writer.event(event).unwrap();
        }
        writer.finish(&bundle).unwrap();
        let original = TapeReader::open(&bundle)
            .unwrap()
            .read("events.jsonl", 2 * 1024 * 1024)
            .unwrap();
        let cache = root.join("cache");
        let index = Arc::new(TapeIndex::open(&bundle, &cache).unwrap());
        assert_eq!(index.frames()[0].video_frame, None);
        assert_eq!(index.frames()[1].video_frame, Some(1));
        let (mut stream, length) = index.clone().events(None, true).unwrap();
        let mut bytes = Vec::new();
        assert_eq!(stream.read_to_end(&mut bytes).unwrap(), length);
        assert_eq!(bytes, original);
        let (mut stream, length) = index
            .clone()
            .channel_events(&["sample", "sample", "absent"], true)
            .unwrap();
        bytes.clear();
        assert_eq!(stream.read_to_end(&mut bytes).unwrap(), length);
        let expected: Vec<_> = original
            .split_inclusive(|&byte| byte == b'\n')
            .enumerate()
            .filter(|(index, _)| *index != 1)
            .flat_map(|(_, line)| line.iter().copied())
            .collect();
        assert_eq!(bytes, expected);
        let (mut stream, length) = index.clone().events(Some(0), false).unwrap();
        bytes.clear();
        assert_eq!(stream.read_to_end(&mut bytes).unwrap(), length);
        let events: Vec<Value> = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(
            events,
            inputs[1..3]
                .iter()
                .map(|event| json!(event))
                .collect::<Vec<_>>()
        );
        let folder = index.events.as_ref().unwrap().parent().unwrap();
        fs::remove_file(folder.join("index.json")).unwrap();
        File::create(folder.join("index.json.writing")).unwrap();
        let restored = TapeIndex::open(&bundle, &cache).unwrap();
        assert!(restored.events.is_some());
        assert!(!folder.join("index.json.writing").exists());
        let blocked = root.join("blocked-cache");
        File::create(&blocked).unwrap();
        let fallback = Arc::new(TapeIndex::open(&bundle, &blocked).unwrap());
        assert_eq!(fallback.frames()[0].video_frame, None);
        assert!(fallback.events(Some(0), true).is_err());
        drop(stream);
        fs::remove_dir_all(root).unwrap();
    }
}
