//! Ingestão das mensagens de uma conexão já autorizada (`hello` aceito). É uma máquina de
//! estados sem socket: recebe o texto e devolve as mensagens a enviar e se a conexão deve
//! fechar. O servidor só repassa. Pasta, relógio e destino do log são injetados.

use crate::clock::{self, Clock};
use crate::protocol::{
    parse_client_message, ClientMessage, ErrorCode, Event, ServerMessage, SessionStart, StopReason,
};
use crate::state::{AppState, Contagens, Sessao};
use crate::store::{ErroStore, Meta, SessionId, StatusSessao, Store};
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Value};
use std::sync::Arc;

pub const LIMITE_EVENTOS: u64 = 200_000;
pub const RETENCAO_DIAS: i64 = 30;

/// Destino do log. O núcleo só escreve tipo de mensagem, códigos e identificadores,
/// nunca o conteúdo recebido.
pub trait Registro: Send + Sync {
    fn linha(&self, texto: &str);
}

pub struct RegistroStderr;

impl Registro for RegistroStderr {
    fn linha(&self, texto: &str) {
        eprintln!("[sondagem] {texto}");
    }
}

/// Por que a sessão terminou (`endReason` no meta e no relatório).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Motivo {
    User,
    TabClosed,
    Detached,
    LeftDomain,
    ConnectionLost,
    Error,
    Timeout,
    Interrupted,
    App,
    AppClosed,
    PairingRegenerated,
}

impl Motivo {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::TabClosed => "tab_closed",
            Self::Detached => "detached",
            Self::LeftDomain => "left_domain",
            Self::ConnectionLost => "connection_lost",
            Self::Error => "error",
            Self::Timeout => "timeout",
            Self::Interrupted => "interrupted",
            Self::App => "app",
            Self::AppClosed => "app_closed",
            Self::PairingRegenerated => "pairing_regenerated",
        }
    }

    /// Quando ninguém estava conectado até o fim, a duração vem dos dados, não do relógio.
    fn duracao_pelos_dados(self) -> bool {
        matches!(self, Self::Interrupted | Self::Timeout)
    }
}

impl From<StopReason> for Motivo {
    fn from(r: StopReason) -> Self {
        match r {
            StopReason::User => Self::User,
            StopReason::TabClosed => Self::TabClosed,
            StopReason::Detached => Self::Detached,
            StopReason::LeftDomain => Self::LeftDomain,
            StopReason::ConnectionLost => Self::ConnectionLost,
            StopReason::Error => Self::Error,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ErroEncerrar {
    NaoEncontrada,
    JaEncerrada,
    Gravacao,
}

/// O que uma conexão sabe: a sessão que abriu e se ela já terminou.
#[derive(Debug, Default)]
pub struct Conexao {
    sessao: Option<SessionId>,
    encerrada: bool,
}

#[derive(Debug, Default)]
pub struct Resposta {
    pub mensagens: Vec<ServerMessage>,
    pub fechar: bool,
}

impl Resposta {
    fn com(m: ServerMessage) -> Self {
        Self { mensagens: vec![m], fechar: false }
    }

    fn erro(codigo: ErrorCode, fechar: bool) -> Self {
        Self { mensagens: vec![ServerMessage::error(codigo)], fechar }
    }

    /// Fecha sem responder (falha interna, como erro de gravação: o `ack` não pode sair).
    fn so_fechar() -> Self {
        Self { mensagens: vec![], fechar: true }
    }
}

pub struct Ingest {
    store: Store,
    estado: AppState,
    relogio: Arc<dyn Clock>,
    registro: Arc<dyn Registro>,
    limite_eventos: u64,
}

impl Ingest {
    pub fn novo(store: Store, relogio: Arc<dyn Clock>, registro: Arc<dyn Registro>) -> Self {
        Self { store, estado: AppState::default(), relogio, registro, limite_eventos: LIMITE_EVENTOS }
    }

    pub fn com_limite(mut self, limite: u64) -> Self {
        self.limite_eventos = limite;
        self
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    pub fn sessoes_abertas(&self) -> usize {
        self.estado.abertas()
    }

    pub fn processar(&self, conexao: &mut Conexao, texto: &str) -> Resposta {
        let mensagem = match parse_client_message(texto) {
            Ok(m) => m,
            Err(e) => {
                self.registro.linha(&format!("mensagem recusada: tipo={} codigo={}", e.message_type, e.code.as_str()));
                return Resposta::erro(e.code, true);
            }
        };
        if conexao.encerrada {
            return Resposta::erro(ErrorCode::InvalidMessage, true);
        }
        match mensagem {
            // `hello` repetido: o servidor já tratou o primeiro.
            ClientMessage::Hello(_) => Resposta::erro(ErrorCode::InvalidMessage, true),
            ClientMessage::SessionStart(s) => self.iniciar(conexao, &s),
            ClientMessage::Batch(b) => match conexao.sessao {
                Some(id) => self.lote(id, b.seq, &b.events),
                None => Resposta::erro(ErrorCode::InvalidMessage, true),
            },
            ClientMessage::SessionStop(s) => match conexao.sessao {
                Some(id) => self.parar(conexao, id, s.reason.into()),
                None => Resposta::erro(ErrorCode::InvalidMessage, true),
            },
        }
    }

    fn iniciar(&self, conexao: &mut Conexao, s: &SessionStart) -> Resposta {
        // No máximo uma sessão por conexão.
        if conexao.sessao.is_some() {
            return Resposta::erro(ErrorCode::InvalidMessage, true);
        }
        let id = SessionId::novo();
        let inicio = clock::formatar(self.relogio.agora());
        let meta = Meta::nova(id, s, inicio.clone());
        if self.store.criar(&meta).is_err() {
            self.registro.linha("falha ao criar a sessão em disco");
            return Resposta::so_fechar();
        }
        self.estado.inserir(Sessao::nova(id, meta));
        conexao.sessao = Some(id);
        self.registro.linha(&format!("sessão iniciada: id={id}"));
        Resposta::com(ServerMessage::SessionStarted { session_id: id.to_string(), started_at: inicio })
    }

    /// Ordem: sessão existe, duplicata, limite, gravação, `ack`. O `ack` só sai depois da
    /// gravação, e uma falha de gravação não avança o `seq` nem a contagem.
    fn lote(&self, id: SessionId, seq: u64, eventos: &[Event]) -> Resposta {
        let Some(sessao) = self.estado.obter(id) else {
            return Resposta::erro(ErrorCode::SessionClosed, true);
        };
        let mut s = sessao.lock().unwrap();
        if s.meta.status == StatusSessao::Done {
            return Resposta::erro(ErrorCode::SessionClosed, true);
        }
        if s.ultimo_seq.is_some_and(|ultimo| seq <= ultimo) {
            return Resposta::com(ServerMessage::Ack { seq, duplicate: Some(true) });
        }
        if s.total_eventos + eventos.len() as u64 > self.limite_eventos {
            // A conexão continua aberta: a extensão ainda envia `session.stop`.
            self.registro.linha(&format!("limite de eventos excedido: id={id}"));
            return Resposta::erro(ErrorCode::LimitExceeded, false);
        }
        if self.store.acrescentar(id, eventos).is_err() {
            self.registro.linha(&format!("falha ao gravar o lote: id={id}"));
            return Resposta::so_fechar();
        }
        s.registrar(seq, eventos);
        Resposta::com(ServerMessage::Ack { seq, duplicate: None })
    }

    fn parar(&self, conexao: &mut Conexao, id: SessionId, motivo: Motivo) -> Resposta {
        match self.encerrar(id, motivo) {
            Ok(_) => {
                conexao.encerrada = true;
                Resposta::com(ServerMessage::ReportReady { session_id: id.to_string(), status: "done".into() })
            }
            Err(ErroEncerrar::Gravacao) => Resposta::so_fechar(),
            Err(_) => Resposta::erro(ErrorCode::SessionClosed, true),
        }
    }

    /// Encerra uma sessão aberta. Ordem: relatório, meta encerrado, sessão sai da memória.
    /// Idempotente: uma segunda chamada (conexão e regeneração ao mesmo tempo) recebe erro.
    pub fn encerrar(&self, id: SessionId, motivo: Motivo) -> Result<Value, ErroEncerrar> {
        let sessao = self.estado.obter(id).ok_or(ErroEncerrar::NaoEncontrada)?;
        let mut s = sessao.lock().unwrap();
        if s.meta.status == StatusSessao::Done {
            return Err(ErroEncerrar::JaEncerrada);
        }
        let fim = self.relogio.agora();
        let relatorio = montar_relatorio(&s.meta, &s.contagens, s.t_max, motivo, fim);
        self.store.gravar_relatorio(id, &relatorio).map_err(|_| ErroEncerrar::Gravacao)?;
        let mut meta = s.meta.clone();
        meta.status = StatusSessao::Done;
        meta.ended_at = Some(clock::formatar(fim));
        meta.end_reason = Some(motivo.as_str().to_string());
        self.store.gravar_meta(&meta).map_err(|_| ErroEncerrar::Gravacao)?;
        s.meta = meta;
        drop(s);
        self.estado.remover(id);
        self.registro.linha(&format!("sessão encerrada: id={id} motivo={}", motivo.as_str()));
        Ok(relatorio)
    }

    /// Encerra todas as sessões abertas, inclusive as sem conexão viva. Devolve quantas.
    pub fn encerrar_todas(&self, motivo: Motivo) -> usize {
        self.estado.ids().into_iter().filter(|id| self.encerrar(*id, motivo).is_ok()).count()
    }

    /// Ao abrir: encerra com `interrupted` as sessões que ficaram abertas e apaga as encerradas
    /// há mais de 30 dias. Problemas viram avisos; nunca impedem a abertura.
    pub fn recuperar(&self) -> Vec<String> {
        let mut avisos = Vec::new();
        let agora = self.relogio.agora();
        for meta in self.store.listar() {
            let Some(id) = meta.id() else { continue };
            match meta.status {
                StatusSessao::Open => {
                    if self.fechar_interrompida(id, meta, agora).is_err() {
                        avisos.push(format!("Não foi possível recuperar a sessão {id}."));
                    }
                }
                StatusSessao::Done => {
                    let encerrada = meta.ended_at.as_deref().and_then(clock::ler);
                    if encerrada.is_some_and(|fim| agora - fim > Duration::days(RETENCAO_DIAS)) {
                        self.store.remover_arquivos(id);
                        self.registro.linha(&format!("sessão antiga removida: id={id}"));
                    }
                }
            }
        }
        avisos
    }

    fn fechar_interrompida(&self, id: SessionId, mut meta: Meta, agora: DateTime<Utc>) -> Result<(), ErroStore> {
        let eventos = self.store.ler_eventos(id)?;
        let mut contagens = Contagens::default();
        let mut t_max: f64 = 0.0;
        for e in &eventos {
            contagens.somar(e);
            t_max = t_max.max(e.t());
        }
        let relatorio = montar_relatorio(&meta, &contagens, t_max, Motivo::Interrupted, agora);
        self.store.gravar_relatorio(id, &relatorio)?;
        meta.status = StatusSessao::Done;
        meta.ended_at = Some(clock::formatar(agora));
        meta.end_reason = Some(Motivo::Interrupted.as_str().to_string());
        self.store.gravar_meta(&meta)?;
        self.registro.linha(&format!("sessão interrompida recuperada: id={id}"));
        Ok(())
    }
}

/// Relatório mínimo da etapa 3: identificação, duração e contagens. O resumo, os problemas e
/// as notas entram na etapa 7, no mesmo arquivo.
fn montar_relatorio(meta: &Meta, contagens: &Contagens, t_max: f64, motivo: Motivo, fim: DateTime<Utc>) -> Value {
    let inicio = clock::ler(&meta.started_at);
    let ms = if motivo.duracao_pelos_dados() {
        t_max
    } else {
        inicio.map_or(t_max, |i| (fim - i).num_milliseconds().max(0) as f64)
    };
    json!({
        "sessionId": meta.session_id,
        "host": meta.host,
        "label": meta.label,
        "status": "done",
        "partial": false,
        "endReason": motivo.as_str(),
        "startedAt": meta.started_at,
        "endedAt": clock::formatar(fim),
        "durationSec": (ms / 100.0).round() / 10.0,
        "eventCounts": contagens,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::RelogioFixo;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Captura(Mutex<Vec<String>>);

    impl Registro for Captura {
        fn linha(&self, texto: &str) {
            self.0.lock().unwrap().push(texto.to_string());
        }
    }

    struct Cenario {
        ingest: Ingest,
        dir: tempfile::TempDir,
        log: Arc<Captura>,
        relogio: Arc<RelogioFixo>,
    }

    fn cenario_com_limite(limite: u64) -> Cenario {
        let dir = tempfile::tempdir().unwrap();
        let log = Arc::new(Captura::default());
        let relogio = Arc::new(RelogioFixo::em("2026-12-13T14:00:00Z"));
        let store = Store::abrir(&dir.path().join("monitor")).unwrap();
        let ingest = Ingest::novo(store, relogio.clone(), log.clone()).com_limite(limite);
        Cenario { ingest, dir, log, relogio }
    }

    fn cenario() -> Cenario {
        cenario_com_limite(LIMITE_EVENTOS)
    }

    fn inicio() -> String {
        json!({"type":"session.start","host":"www.exemplo.com.br","urlPath":"/cotacoes","label":"teste",
            "config":{"priceSelector":".p","wsUrlFilter":null,"sampleIntervalMs":1000}})
        .to_string()
    }

    fn lote(seq: u64, de: u64, n: u64) -> String {
        let eventos: Vec<Value> = (de..de + n).map(|i| json!({"type":"sample","t": i as f64 * 1000.0})).collect();
        json!({"type":"batch","seq":seq,"events":eventos}).to_string()
    }

    fn json_de(r: &Resposta) -> Value {
        serde_json::from_str(&r.mensagens[0].to_json()).unwrap()
    }

    fn linhas_gravadas(c: &Cenario, conexao: &Conexao) -> usize {
        let id = conexao.sessao.unwrap();
        c.ingest.store().ler_eventos(id).unwrap().len()
    }

    /// Conexão com sessão aberta.
    fn aberta(c: &Cenario) -> Conexao {
        let mut conexao = Conexao::default();
        let r = c.ingest.processar(&mut conexao, &inicio());
        assert_eq!(json_de(&r)["type"], "session.started");
        conexao
    }

    #[test]
    fn ingest_limite_padrao_e_de_200_mil_eventos() {
        assert_eq!(LIMITE_EVENTOS, 200_000);
        assert_eq!(RETENCAO_DIAS, 30);
    }

    #[test]
    fn ingest_session_start_cria_a_sessao() {
        let c = cenario();
        let mut conexao = Conexao::default();
        let r = c.ingest.processar(&mut conexao, &inicio());
        let m = json_de(&r);
        assert_eq!(m["type"], "session.started");
        assert_eq!(m["startedAt"], "2026-12-13T14:00:00.000Z");
        assert!(SessionId::parse(m["sessionId"].as_str().unwrap()).is_some());
        assert!(!r.fechar);
        assert_eq!(c.ingest.sessoes_abertas(), 1);
        let meta = c.ingest.store().ler_meta(conexao.sessao.unwrap()).unwrap();
        assert_eq!(meta.status, StatusSessao::Open);
        assert_eq!(meta.host, "www.exemplo.com.br");
    }

    #[test]
    fn ingest_session_start_invalido_nao_cria_sessao() {
        let c = cenario();
        let mut conexao = Conexao::default();
        let ruim = inicio().replace("www.exemplo.com.br", "http://x");
        let r = c.ingest.processar(&mut conexao, &ruim);
        assert_eq!(json_de(&r)["code"], "invalid_message");
        assert!(r.fechar);
        assert_eq!(c.ingest.sessoes_abertas(), 0);
        assert_eq!(c.ingest.store().listar().len(), 0);
    }

    #[test]
    fn ingest_grava_o_lote_antes_do_ack() {
        let c = cenario();
        let mut conexao = aberta(&c);
        for (seq, de) in [(1u64, 0u64), (2, 60), (3, 120)] {
            let r = c.ingest.processar(&mut conexao, &lote(seq, de, 60));
            assert_eq!(json_de(&r), json!({"type":"ack","seq":seq}));
            // No instante em que o `ack` existe, as linhas do lote já estão no disco.
            assert_eq!(linhas_gravadas(&c, &conexao) as u64, (seq) * 60);
        }
    }

    #[test]
    fn ingest_primeiro_lote_com_seq_zero_e_aceito() {
        let c = cenario();
        let mut conexao = aberta(&c);
        let r = c.ingest.processar(&mut conexao, &lote(0, 0, 3));
        assert_eq!(json_de(&r), json!({"type":"ack","seq":0}));
        assert_eq!(linhas_gravadas(&c, &conexao), 3);
    }

    #[test]
    fn ingest_lote_reenviado_vira_duplicata_e_nao_grava_de_novo() {
        let c = cenario();
        let mut conexao = aberta(&c);
        c.ingest.processar(&mut conexao, &lote(12, 0, 5));
        let r = c.ingest.processar(&mut conexao, &lote(12, 0, 5));
        assert_eq!(json_de(&r), json!({"type":"ack","seq":12,"duplicate":true}));
        // Um número menor também é duplicata; saltos para cima são aceitos.
        let r = c.ingest.processar(&mut conexao, &lote(7, 0, 5));
        assert_eq!(json_de(&r)["duplicate"], true);
        let r = c.ingest.processar(&mut conexao, &lote(20, 5, 5));
        assert_eq!(json_de(&r), json!({"type":"ack","seq":20}));
        assert_eq!(linhas_gravadas(&c, &conexao), 10);
    }

    #[test]
    fn ingest_limite_de_eventos_cada_caso() {
        let c = cenario_com_limite(10);
        let mut conexao = aberta(&c);
        // Exatamente no limite: aceito.
        assert_eq!(json_de(&c.ingest.processar(&mut conexao, &lote(1, 0, 6)))["type"], "ack");
        assert_eq!(json_de(&c.ingest.processar(&mut conexao, &lote(2, 6, 4)))["type"], "ack");
        // Mais um: recusado, sem fechar a conexão.
        let r = c.ingest.processar(&mut conexao, &lote(3, 10, 1));
        assert_eq!(json_de(&r)["code"], "limit_exceeded");
        assert!(!r.fechar);
        // O lote seguinte também é recusado, e nada foi gravado.
        let r = c.ingest.processar(&mut conexao, &lote(4, 11, 1));
        assert_eq!(json_de(&r)["code"], "limit_exceeded");
        assert_eq!(linhas_gravadas(&c, &conexao), 10);
        // Duplicata de um lote antigo continua recebendo `ack`, mesmo com a sessão cheia.
        let r = c.ingest.processar(&mut conexao, &lote(2, 6, 4));
        assert_eq!(json_de(&r)["duplicate"], true);
    }

    #[test]
    fn ingest_lote_que_cruza_o_limite_e_recusado_inteiro() {
        let c = cenario_com_limite(10);
        let mut conexao = aberta(&c);
        c.ingest.processar(&mut conexao, &lote(1, 0, 8));
        let r = c.ingest.processar(&mut conexao, &lote(2, 8, 5));
        assert_eq!(json_de(&r)["code"], "limit_exceeded");
        assert_eq!(linhas_gravadas(&c, &conexao), 8);
    }

    #[test]
    fn ingest_sessao_cheia_ainda_encerra_com_relatorio() {
        let c = cenario_com_limite(5);
        let mut conexao = aberta(&c);
        c.ingest.processar(&mut conexao, &lote(1, 0, 5));
        let r = c.ingest.processar(&mut conexao, &lote(2, 5, 1));
        assert_eq!(json_de(&r)["code"], "limit_exceeded");
        assert!(!r.fechar);
        let r = c.ingest.processar(&mut conexao, r#"{"type":"session.stop","reason":"user"}"#);
        let m = json_de(&r);
        assert_eq!(m["type"], "report.ready");
        assert_eq!(m["status"], "done");
    }

    #[test]
    fn ingest_texto_em_campo_numerico_recusa_o_lote_inteiro() {
        let c = cenario();
        let mut conexao = aberta(&c);
        c.ingest.processar(&mut conexao, &lote(1, 0, 2));
        let ruim = r#"{"type":"batch","seq":2,"events":[{"type":"sample","t":1},{"type":"sample","t":2,"nodes":"123.456.789-09"}]}"#;
        let r = c.ingest.processar(&mut conexao, ruim);
        assert_eq!(json_de(&r)["code"], "invalid_message");
        assert!(r.fechar);
        // Nada do lote ruim foi gravado e o `seq` não avançou: o seq 2 ainda pode ser usado.
        assert_eq!(linhas_gravadas(&c, &conexao), 2);
        assert_eq!(json_de(&c.ingest.processar(&mut conexao, &lote(2, 2, 1)))["type"], "ack");
    }

    #[test]
    fn ingest_estados_inesperados_dao_invalid_message_e_fecham() {
        let c = cenario();
        let parar = r#"{"type":"session.stop","reason":"user"}"#;
        let hello = r#"{"type":"hello","v":1,"pairingCode":"AAAA-AAAA","extensionVersion":"1"}"#;
        // Antes do `session.start`.
        for texto in [lote(1, 0, 1).as_str(), parar] {
            let mut conexao = Conexao::default();
            let r = c.ingest.processar(&mut conexao, texto);
            assert_eq!(json_de(&r)["code"], "invalid_message");
            assert!(r.fechar);
        }
        // Segundo `session.start` e `hello` repetido.
        let mut conexao = aberta(&c);
        for texto in [inicio().as_str(), hello] {
            let r = c.ingest.processar(&mut conexao, texto);
            assert_eq!(json_de(&r)["code"], "invalid_message");
            assert!(r.fechar);
        }
        assert_eq!(c.ingest.sessoes_abertas(), 1);
        // Depois do `report.ready`, qualquer mensagem é recusada.
        assert_eq!(json_de(&c.ingest.processar(&mut conexao, parar))["type"], "report.ready");
        let r = c.ingest.processar(&mut conexao, &lote(1, 0, 1));
        assert_eq!(json_de(&r)["code"], "invalid_message");
        assert!(r.fechar);
    }

    #[test]
    fn ingest_falha_de_gravacao_nao_avanca_o_seq_nem_envia_ack() {
        let c = cenario();
        let mut conexao = aberta(&c);
        let id = conexao.sessao.unwrap();
        let caminho = c.ingest.store().pasta().join(format!("{id}.jsonl"));
        // Troca o arquivo de eventos por uma pasta: abrir para escrita falha.
        std::fs::remove_file(&caminho).unwrap();
        std::fs::create_dir(&caminho).unwrap();
        let r = c.ingest.processar(&mut conexao, &lote(1, 0, 3));
        assert!(r.mensagens.is_empty(), "não pode haver ack");
        assert!(r.fechar);
        // Conserta e reenvia o mesmo `seq`: é um lote novo, não uma duplicata.
        std::fs::remove_dir(&caminho).unwrap();
        std::fs::File::create(&caminho).unwrap();
        let r = c.ingest.processar(&mut conexao, &lote(1, 0, 3));
        assert_eq!(json_de(&r), json!({"type":"ack","seq":1}));
        assert_eq!(linhas_gravadas(&c, &conexao), 3);
    }

    #[test]
    fn ingest_stop_grava_relatorio_e_encerra_a_sessao() {
        let c = cenario();
        let mut conexao = aberta(&c);
        let id = conexao.sessao.unwrap();
        c.ingest.processar(&mut conexao, &lote(1, 0, 3));
        c.relogio.avancar(Duration::seconds(90));
        let r = c.ingest.processar(&mut conexao, r#"{"type":"session.stop","reason":"user"}"#);
        assert_eq!(json_de(&r), json!({"type":"report.ready","sessionId":id.to_string(),"status":"done"}));
        // O relatório já está em disco quando a resposta existe.
        let rel = c.ingest.store().ler_relatorio(id).unwrap();
        assert_eq!(rel["status"], "done");
        assert_eq!(rel["partial"], false);
        assert_eq!(rel["durationSec"], 90.0);
        assert_eq!(rel["endReason"], "user");
        assert_eq!(rel["eventCounts"]["sample"], 3);
        let meta = c.ingest.store().ler_meta(id).unwrap();
        assert_eq!(meta.status, StatusSessao::Done);
        assert_eq!(c.ingest.sessoes_abertas(), 0);
        // Encerrar de novo é recusado.
        assert_eq!(c.ingest.encerrar(id, Motivo::App), Err(ErroEncerrar::NaoEncontrada));
    }

    #[test]
    fn ingest_log_so_tem_tipos_codigos_e_identificadores() {
        let c = cenario();
        let mut conexao = aberta(&c);
        let ruim = r#"{"type":"batch","seq":1,"events":[{"type":"sample","t":1,"saldo":"R$ 9.999,99"}]}"#;
        c.ingest.processar(&mut conexao, ruim);
        c.ingest.processar(&mut conexao, "123.456.789-09 não é json");
        let log = c.log.0.lock().unwrap().join("\n");
        assert!(log.contains("tipo=batch codigo=invalid_message"));
        for proibido in ["saldo", "9.999", "123.456", "exemplo.com.br", "cotacoes"] {
            assert!(!log.contains(proibido), "o log vazou {proibido}: {log}");
        }
        let _ = &c.dir;
    }
}
