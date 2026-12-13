//! Relógio injetável: o núcleo nunca chama `Utc::now()` direto, para os testes controlarem o tempo.

use chrono::{DateTime, Duration, SecondsFormat, Utc};
use std::sync::Mutex;

pub trait Clock: Send + Sync {
    fn agora(&self) -> DateTime<Utc>;
}

pub struct RelogioSistema;

impl Clock for RelogioSistema {
    fn agora(&self) -> DateTime<Utc> {
        Utc::now()
    }
}

/// Relógio de teste: fica parado até alguém avançá-lo.
pub struct RelogioFixo(Mutex<DateTime<Utc>>);

impl RelogioFixo {
    pub fn em(instante: &str) -> Self {
        Self(Mutex::new(instante.parse().expect("instante RFC 3339")))
    }

    pub fn definir(&self, instante: DateTime<Utc>) {
        *self.0.lock().unwrap() = instante;
    }

    pub fn avancar(&self, d: Duration) {
        *self.0.lock().unwrap() += d;
    }
}

impl Clock for RelogioFixo {
    fn agora(&self) -> DateTime<Utc> {
        *self.0.lock().unwrap()
    }
}

/// `2026-12-13T14:00:00.000Z`: milissegundos e `Z`, como nas fixtures do protocolo.
pub fn formatar(instante: DateTime<Utc>) -> String {
    instante.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn ler(texto: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(texto).ok().map(|d| d.with_timezone(&Utc))
}
