//! Owner-only WebAuthn for the LAN portal. Browser sessions and challenges are ephemeral.
use crate::{
    portal::{equal, header_value, private_dir},
    server::{header, reply},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use frametape::transfer::{HOST, digest_bytes};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tiny_http::{Method, Request, Response};
use webauthn_rs::prelude::*;

pub(crate) const ORIGIN: &str = "https://tape.api.haus";
const CHALLENGE_COOKIE: &str = "__Host-frametape-challenge";
const SESSION_COOKIE: &str = "__Host-frametape-session";
const CHALLENGE_AGE: Duration = Duration::from_secs(300);
const SESSION_AGE: Duration = Duration::from_secs(12 * 60 * 60);
const CHALLENGE_LIMIT: usize = 256;
const SESSION_LIMIT: usize = 64;

pub(crate) struct BrowserAuth {
    webauthn: Webauthn,
    path: PathBuf,
    enrollment_verifier: Option<String>,
    state: Mutex<Owner>,
}

struct Owner {
    credential: Option<Passkey>,
    challenges: HashMap<String, (Instant, Ceremony)>,
    sessions: HashMap<String, Instant>,
    failed_enrollments: Vec<Instant>,
}

enum Ceremony {
    Enroll(PasskeyRegistration),
    SignIn(PasskeyAuthentication),
}

#[derive(Deserialize)]
struct Start {
    password: Option<String>,
}

type AuthFailure = (u16, &'static str);

impl BrowserAuth {
    pub(crate) fn open(enrollment_verifier: Option<String>) -> io::Result<Self> {
        let config = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
            .ok_or_else(|| io::Error::other("portal configuration directory unavailable"))?
            .join("frametape");
        Self::open_at(config, enrollment_verifier)
    }

    fn open_at(config: PathBuf, enrollment_verifier: Option<String>) -> io::Result<Self> {
        private_dir(&config)?;
        let path = config.join("portal-passkey.json");
        let credential = match File::open(&path) {
            Ok(file) => {
                if file.metadata()?.len() > 131072 {
                    return Err(io::Error::other("owner passkey record is too large"));
                }
                Some(serde_json::from_reader(file).map_err(io::Error::other)?)
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => return Err(error),
        };
        let origin = Url::parse(ORIGIN).map_err(io::Error::other)?;
        let webauthn = WebauthnBuilder::new(HOST, &origin)
            .map_err(io::Error::other)?
            .rp_name("FrameTape")
            .build()
            .map_err(io::Error::other)?;
        Ok(Self {
            webauthn,
            path,
            enrollment_verifier,
            state: Mutex::new(Owner {
                credential,
                challenges: HashMap::new(),
                sessions: HashMap::new(),
                failed_enrollments: Vec::new(),
            }),
        })
    }

    pub(crate) fn signed_in(&self, request: &Request) -> bool {
        cookie_digest(request, SESSION_COOKIE).is_some_and(|token| {
            self.state
                .lock()
                .unwrap()
                .sessions
                .get(&token)
                .is_some_and(|deadline| Instant::now() < *deadline)
        })
    }

    pub(crate) fn screen(&self, request: Request) -> io::Result<()> {
        let enrollment = self.state.lock().unwrap().credential.is_none();
        let page = include_str!("../../../app/signin.html").replace(
            "__SIGNIN_MODE__",
            if !enrollment {
                "signin"
            } else if self.enrollment_verifier.is_some() {
                "enroll"
            } else {
                "unavailable"
            },
        );
        request.respond(Response::from_string(crate::server::apply_review_theme(&page))
            .with_header(header("Content-Type", "text/html; charset=utf-8"))
            .with_header(header("Cache-Control", "no-store"))
            .with_header(header("X-Content-Type-Options", "nosniff"))
            .with_header(header("Referrer-Policy", "no-referrer"))
            .with_header(header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")))
    }

    pub(crate) fn handle(&self, mut request: Request, route: &str) -> io::Result<()> {
        if request.method() == &Method::Get {
            let script = match route {
                "auth/signin.js" => Some(include_str!("../../../app/signin.js")),
                "auth/page-zoom.js" => Some(include_str!("../../../app/page-zoom.js")),
                "auth/review-icons.js" => Some(include_str!("../../../app/review-icons.js")),
                _ => None,
            };
            if let Some(script) = script {
                return reply(request, 200, "text/javascript", script);
            }
        }
        if request.method() != &Method::Post || header_value(&request, "Origin") != Some(ORIGIN) {
            return reply(request, 403, "text/plain", "Invalid sign-in request");
        }
        if route == "auth/logout" {
            if let Some(token) = cookie_digest(&request, SESSION_COOKIE) {
                self.state.lock().unwrap().sessions.remove(&token);
            }
            return request.respond(
                Response::empty(204)
                    .with_header(header("Cache-Control", "no-store"))
                    .with_header(header(
                        "Set-Cookie",
                        &cookie(SESSION_COOKIE, "", Duration::ZERO),
                    )),
            );
        }
        if !matches!(route, "auth/start" | "auth/finish") {
            return reply(request, 404, "text/plain", "Unknown sign-in request");
        }
        let mut body = Vec::new();
        request.as_reader().take(131073).read_to_end(&mut body)?;
        if body.len() > 131072 {
            return reply(request, 413, "text/plain", "Sign-in request is too large");
        }
        if route == "auth/start" {
            let Ok(start) = serde_json::from_slice::<Start>(&body) else {
                return reply(request, 400, "text/plain", "Invalid sign-in request");
            };
            let renewal = cookie_digest(&request, CHALLENGE_COOKIE);
            return match self.start(start, renewal) {
                Ok((token, options)) => request.respond(
                    Response::from_string(options.to_string())
                        .with_header(header("Content-Type", "application/json"))
                        .with_header(header("Cache-Control", "no-store"))
                        .with_header(header(
                            "Set-Cookie",
                            &cookie(CHALLENGE_COOKIE, &token, CHALLENGE_AGE),
                        )),
                ),
                Err((status, message)) => reply(request, status, "text/plain", message),
            };
        }
        match self.finish(cookie_digest(&request, CHALLENGE_COOKIE), &body) {
            Ok(token) => request.respond(
                Response::empty(204)
                    .with_header(header("Cache-Control", "no-store"))
                    .with_header(header(
                        "Set-Cookie",
                        &cookie(SESSION_COOKIE, &token, SESSION_AGE),
                    ))
                    .with_header(header(
                        "Set-Cookie",
                        &cookie(CHALLENGE_COOKIE, "", Duration::ZERO),
                    )),
            ),
            Err((status, message)) => reply(request, status, "text/plain", message),
        }
    }

    fn start(
        &self,
        start: Start,
        previous: Option<String>,
    ) -> Result<(String, Value), AuthFailure> {
        let mut state = self.state.lock().unwrap();
        let now = Instant::now();
        state.challenges.retain(|_, (deadline, _)| now < *deadline);
        if let Some(previous) = previous {
            state.challenges.remove(&previous);
        }
        let (options, ceremony) = if let Some(credential) = &state.credential {
            if start.password.is_some() {
                return Err((409, "Passkey already set up. Reload to sign in."));
            }
            let (options, state) = self
                .webauthn
                .start_passkey_authentication(std::slice::from_ref(credential))
                .map_err(|_| unavailable())?;
            (
                json!({"enroll":false,"options":options.public_key}),
                Ceremony::SignIn(state),
            )
        } else {
            let expected = self.enrollment_verifier.as_ref().ok_or_else(unavailable)?;
            let password = start
                .password
                .ok_or((400, "Enter your existing portal password"))?;
            state
                .failed_enrollments
                .retain(|last| now.duration_since(*last) < Duration::from_secs(60));
            if state.failed_enrollments.len() >= 5 {
                return Err((429, "Too many attempts. Try again in a minute."));
            }
            if !equal(&digest_bytes(password.as_bytes()), expected) {
                state.failed_enrollments.push(now);
                return Err((401, "Portal password did not match"));
            }
            let (options, state) = self
                .webauthn
                .start_passkey_registration(Uuid::new_v4(), "owner", "FrameTape owner", None)
                .map_err(|_| unavailable())?;
            let mut options =
                serde_json::to_value(options.public_key).map_err(|_| unavailable())?;
            options["authenticatorSelection"]["residentKey"] = json!("required");
            options["authenticatorSelection"]["requireResidentKey"] = json!(true);
            (
                json!({"enroll":true,"options":options}),
                Ceremony::Enroll(state),
            )
        };
        if state.challenges.len() >= CHALLENGE_LIMIT
            && let Some(oldest) = state
                .challenges
                .iter()
                .min_by_key(|(_, (deadline, _))| *deadline)
                .map(|(token, _)| token.clone())
        {
            state.challenges.remove(&oldest);
        }
        let token = random_token().map_err(|_| unavailable())?;
        state.challenges.insert(
            digest_bytes(token.as_bytes()),
            (now + CHALLENGE_AGE, ceremony),
        );
        Ok((token, options))
    }

    fn finish(&self, token: Option<String>, data: &[u8]) -> Result<String, AuthFailure> {
        let mut state = self.state.lock().unwrap();
        let now = Instant::now();
        let (_, ceremony) = token
            .and_then(|token| state.challenges.remove(&token))
            .filter(|(deadline, _)| now < *deadline)
            .ok_or((401, "Sign-in expired. Try again."))?;
        match ceremony {
            Ceremony::Enroll(enrollment) => {
                if state.credential.is_some() {
                    return Err((409, "Passkey already set up. Reload to sign in."));
                }
                let response = serde_json::from_slice(data).map_err(|_| invalid_passkey())?;
                let credential = self
                    .webauthn
                    .finish_passkey_registration(&response, &enrollment)
                    .map_err(|_| invalid_passkey())?;
                self.save(&credential).map_err(|_| unavailable())?;
                state.credential = Some(credential);
                state.challenges.clear();
            }
            Ceremony::SignIn(challenge) => {
                let response = serde_json::from_slice(data).map_err(|_| invalid_passkey())?;
                let result = self
                    .webauthn
                    .finish_passkey_authentication(&response, &challenge)
                    .map_err(|_| invalid_passkey())?;
                let mut credential = state.credential.clone().ok_or_else(invalid_passkey)?;
                if credential
                    .update_credential(&result)
                    .ok_or_else(invalid_passkey)?
                {
                    self.save(&credential).map_err(|_| unavailable())?;
                    state.credential = Some(credential);
                }
            }
        }
        state.sessions.retain(|_, deadline| now < *deadline);
        if state.sessions.len() >= SESSION_LIMIT
            && let Some(oldest) = state
                .sessions
                .iter()
                .min_by_key(|(_, deadline)| *deadline)
                .map(|(token, _)| token.clone())
        {
            state.sessions.remove(&oldest);
        }
        let session = random_token().map_err(|_| unavailable())?;
        state
            .sessions
            .insert(digest_bytes(session.as_bytes()), now + SESSION_AGE);
        Ok(session)
    }

    fn save(&self, credential: &Passkey) -> io::Result<()> {
        let interrupted = self.path.with_extension("json.writing");
        if interrupted.exists() {
            fs::remove_file(interrupted)?;
        }
        frametape::atomic_json(&self.path, credential)
    }
}

fn invalid_passkey() -> AuthFailure {
    (401, "Could not verify the passkey. Try again.")
}

fn unavailable() -> AuthFailure {
    (503, "Passkey sign-in is unavailable")
}

fn random_token() -> io::Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| io::Error::other(error.to_string()))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn cookie(name: &str, value: &str, age: Duration) -> String {
    let same_site = if name == SESSION_COOKIE {
        "Lax"
    } else {
        "Strict"
    };
    format!(
        "{name}={value}; Path=/; Secure; HttpOnly; SameSite={same_site}; Max-Age={}",
        age.as_secs()
    )
}

fn cookie_digest(request: &Request, name: &str) -> Option<String> {
    let value = header_value(request, "Cookie")?
        .split(';')
        .find_map(|part| {
            let (key, value) = part.trim().split_once('=')?;
            (key == name).then_some(value)
        })?;
    (value.len() == 43
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte)))
    .then(|| digest_bytes(value.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enrollment_checks_the_password_and_consumes_the_browser_challenge() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../.agents/scratch/passkey-test")
            .join(random_token().unwrap());
        let auth = BrowserAuth::open_at(directory.clone(), Some(digest_bytes(b"fixture password")))
            .unwrap();
        let start = |password: &str| Start {
            password: Some(password.into()),
        };
        assert_eq!(
            auth.start(start("wrong password"), None).unwrap_err().0,
            401
        );
        let (token, options) = auth.start(start("fixture password"), None).unwrap();
        let selection = &options["options"]["authenticatorSelection"];
        assert_eq!(selection["residentKey"], "required");
        assert_eq!(selection["userVerification"], "required");
        assert_eq!(
            auth.finish(None, b"{}").unwrap_err(),
            (401, "Sign-in expired. Try again.")
        );
        let token = digest_bytes(token.as_bytes());
        assert_eq!(
            auth.finish(Some(token.clone()), b"{}").unwrap_err(),
            invalid_passkey()
        );
        assert_eq!(
            auth.finish(Some(token), b"{}").unwrap_err(),
            (401, "Sign-in expired. Try again.")
        );
        assert!(!auth.path.exists());
        fs::remove_dir(directory).unwrap();
    }
}
