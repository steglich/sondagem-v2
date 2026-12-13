//! Estado em memória das sessões abertas. Cada sessão fica atrás do seu `Mutex`, de modo que
//! gravar, atualizar o `seq` e confirmar formam uma seção única (design D9). Nenhum guard é
//! mantido por cima de um `.await`.

use crate::protocol::Event;
use crate::store::{Meta, SessionId};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Contagens {
    pub sample: u64,
    pub navigation: u64,
    pub gc: u64,
    pub action: u64,
    pub status: u64,
    pub dropped: u64,
}

impl Contagens {
    pub fn somar(&mut self, e: &Event) {
        match e {
            Event::Sample(_) => self.sample += 1,
            Event::Navigation(_) => self.navigation += 1,
            Event::Gc(_) => self.gc += 1,
            Event::Action(_) => self.action += 1,
            Event::Status(_) => self.status += 1,
            Event::Dropped(_) => self.dropped += 1,
        }
    }
}

#[derive(Debug)]
pub struct Sessao {
    pub id: SessionId,
    pub meta: Meta,
    /// `None` até o primeiro lote: a fixture aceita `seq: 0` como primeiro.
    pub ultimo_seq: Option<u64>,
    pub total_eventos: u64,
    pub contagens: Contagens,
    pub t_max: f64,
}

impl Sessao {
    pub fn nova(id: SessionId, meta: Meta) -> Self {
        Self { id, meta, ultimo_seq: None, total_eventos: 0, contagens: Contagens::default(), t_max: 0.0 }
    }

    pub fn registrar(&mut self, seq: u64, eventos: &[Event]) {
        self.ultimo_seq = Some(seq);
        self.total_eventos += eventos.len() as u64;
        for e in eventos {
            self.contagens.somar(e);
            self.t_max = self.t_max.max(e.t());
        }
    }
}

pub type SessaoCompartilhada = Arc<Mutex<Sessao>>;

#[derive(Default)]
pub struct AppState {
    sessoes: Mutex<HashMap<SessionId, SessaoCompartilhada>>,
}

impl AppState {
    pub fn inserir(&self, sessao: Sessao) -> SessaoCompartilhada {
        let id = sessao.id;
        let s = Arc::new(Mutex::new(sessao));
        self.sessoes.lock().unwrap().insert(id, s.clone());
        s
    }

    pub fn obter(&self, id: SessionId) -> Option<SessaoCompartilhada> {
        self.sessoes.lock().unwrap().get(&id).cloned()
    }

    pub fn remover(&self, id: SessionId) {
        self.sessoes.lock().unwrap().remove(&id);
    }

    pub fn ids(&self) -> Vec<SessionId> {
        self.sessoes.lock().unwrap().keys().copied().collect()
    }

    pub fn abertas(&self) -> usize {
        self.sessoes.lock().unwrap().len()
    }
}
