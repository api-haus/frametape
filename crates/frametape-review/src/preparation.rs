//! Bounded background preparation shared by the portal and the local reviewer.
use crate::{index::TapeIndex, media::Playback};
use std::collections::VecDeque;
use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, mpsc};
use std::time::{Duration, Instant};

type Task = Box<dyn FnOnce() + Send>;
type Slot = Arc<(
    Mutex<Option<(Instant, Result<Prepared, (io::ErrorKind, String)>)>>,
    Condvar,
)>;

#[derive(PartialEq, Eq)]
pub(crate) enum Job {
    Index,
    Media(bool),
    Image(u64),
}

#[derive(Clone)]
pub(crate) enum Prepared {
    Index(Arc<TapeIndex>),
    Media(Option<Arc<Playback>>),
    Image(Option<PathBuf>),
}

pub(crate) enum Progress<T> {
    Pending,
    Busy,
    Ready(T),
}

pub(crate) struct Preparation {
    slots: Mutex<VecDeque<(String, Job, Slot)>>,
    queue: mpsc::SyncSender<Task>,
}

impl Preparation {
    pub(crate) fn new() -> io::Result<Self> {
        let queue = workers("frametape-prepare", 2, 8, |task: Task| task())?;
        Ok(Self {
            slots: Mutex::default(),
            queue,
        })
    }

    pub(crate) fn get(
        &self,
        revision: String,
        job: Job,
        wait: bool,
        prepare: impl FnOnce() -> io::Result<Prepared> + Send + 'static,
    ) -> io::Result<Progress<Prepared>> {
        let mut slots = self.slots.lock().unwrap();
        let mut cached = None;
        if let Some(position) = slots
            .iter()
            .position(|(version, kind, _)| *version == revision && *kind == job)
        {
            let entry = slots.remove(position).unwrap();
            let retry = entry
                .2
                .0
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|(finished, result)| {
                    result.is_err() && finished.elapsed() >= Duration::from_secs(5)
                });
            if !retry {
                cached = Some(entry.2.clone());
                slots.push_back(entry);
            }
        }
        let slot = if let Some(cached) = cached {
            cached
        } else {
            if slots.len() >= 24 {
                if let Some(finished) = slots
                    .iter()
                    .position(|(_, _, slot)| slot.0.lock().unwrap().is_some())
                {
                    slots.remove(finished);
                } else {
                    return Ok(Progress::Busy);
                }
            }
            let slot = Arc::new((Mutex::new(None), Condvar::new()));
            let result = slot.clone();
            match self.queue.try_send(Box::new(move || {
                let value = std::panic::catch_unwind(std::panic::AssertUnwindSafe(prepare))
                    .unwrap_or_else(|_| Err(io::Error::other("recording preparation failed")))
                    .map_err(|error| (error.kind(), error.to_string()));
                *result.0.lock().unwrap() = Some((Instant::now(), value));
                result.1.notify_all();
            })) {
                Ok(()) => slots.push_back((revision, job, slot.clone())),
                Err(mpsc::TrySendError::Full(_)) => return Ok(Progress::Busy),
                Err(mpsc::TrySendError::Disconnected(_)) => {
                    return Err(io::Error::other("recording preparation is unavailable"));
                }
            }
            slot
        };
        drop(slots);
        let mut result = slot.0.lock().unwrap();
        if wait {
            result = slot
                .1
                .wait_timeout_while(result, Duration::from_secs(110), |result| result.is_none())
                .unwrap()
                .0;
        }
        match result.as_ref() {
            Some((_, Ok(value))) => Ok(Progress::Ready(value.clone())),
            Some((_, Err((kind, error)))) => Err(io::Error::new(*kind, error.clone())),
            None => Ok(Progress::Pending),
        }
    }
}

pub(crate) fn workers<T: Send + 'static>(
    name: &str,
    count: usize,
    capacity: usize,
    process: impl Fn(T) + Send + Sync + 'static,
) -> io::Result<mpsc::SyncSender<T>> {
    let (queue, receiver) = mpsc::sync_channel(capacity);
    let receiver = Arc::new(Mutex::new(receiver));
    let process = Arc::new(process);
    for _ in 0..count {
        let receiver = receiver.clone();
        let process = process.clone();
        std::thread::Builder::new()
            .name(name.into())
            .spawn(move || {
                loop {
                    let next = receiver.lock().unwrap().recv();
                    match next {
                        Ok(task) => process(task),
                        Err(_) => break,
                    }
                }
            })?;
    }
    Ok(queue)
}
