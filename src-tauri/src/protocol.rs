//! Mensagens entre a extensão e o aplicativo (design D6).
//!
//! Tudo que vem da extensão passa por [`parse_client_message`], que recusa a mensagem
//! inteira se algo estiver fora do esquema. O erro devolvido é opaco de propósito: leva só
//! um código e o tipo da mensagem, nunca o texto recusado nem o nome de um campo, porque o
//! erro do serde cita valores e eles podem ser conteúdo da página.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const PROTOCOL_VERSION: u64 = 1;
pub const MAX_MESSAGE_BYTES: usize = 256 * 1024;
pub const MAX_BATCH_EVENTS: usize = 60;

// ---------------------------------------------------------------- erros

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    PairingInvalid,
    OriginNotAllowed,
    ProtocolMismatch,
    SessionNotFound,
    SessionClosed,
    LimitExceeded,
    InvalidMessage,
}

impl ErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::PairingInvalid => "pairing_invalid",
            Self::OriginNotAllowed => "origin_not_allowed",
            Self::ProtocolMismatch => "protocol_mismatch",
            Self::SessionNotFound => "session_not_found",
            Self::SessionClosed => "session_closed",
            Self::LimitExceeded => "limit_exceeded",
            Self::InvalidMessage => "invalid_message",
        }
    }

    pub fn message(self) -> &'static str {
        match self {
            Self::PairingInvalid => "Código de pareamento inválido.",
            Self::OriginNotAllowed => "Origem não autorizada.",
            Self::ProtocolMismatch => "Versão do protocolo incompatível. Atualize a extensão e o aplicativo.",
            Self::SessionNotFound => "Sessão não encontrada.",
            Self::SessionClosed => "A sessão já foi encerrada.",
            Self::LimitExceeded => "Limite excedido.",
            Self::InvalidMessage => "Mensagem inválida.",
        }
    }
}

/// Erro de protocolo sem nenhum conteúdo da mensagem recusada.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProtocolError {
    pub code: ErrorCode,
    /// Tipo da mensagem, tirado de uma lista fechada ("desconhecida" quando não reconhecido).
    pub message_type: &'static str,
}

const TIPOS_CONHECIDOS: [&str; 4] = ["hello", "session.start", "batch", "session.stop"];

fn tipo_conhecido(tipo: &str) -> &'static str {
    TIPOS_CONHECIDOS.iter().copied().find(|t| *t == tipo).unwrap_or("desconhecida")
}

fn invalida(message_type: &'static str) -> ProtocolError {
    ProtocolError { code: ErrorCode::InvalidMessage, message_type }
}

// ---------------------------------------------------------------- extensão → aplicativo

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type")]
pub enum ClientMessage {
    #[serde(rename = "hello")]
    Hello(Hello),
    #[serde(rename = "session.start")]
    SessionStart(SessionStart),
    #[serde(rename = "batch")]
    Batch(Batch),
    #[serde(rename = "session.stop")]
    SessionStop(SessionStop),
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Hello {
    pub v: u64,
    pub pairing_code: String,
    pub extension_version: String,
    pub resume: Option<Resume>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Resume {
    pub session_id: String,
    pub resume_token: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SessionStart {
    pub host: String,
    pub url_path: String,
    pub label: String,
    pub config: SessionConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SessionConfig {
    pub price_selector: String,
    pub ws_url_filter: Option<String>,
    pub sample_interval_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Batch {
    pub seq: u64,
    pub events: Vec<Event>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SessionStop {
    pub reason: StopReason,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StopReason {
    User,
    TabClosed,
    Detached,
    LeftDomain,
    ConnectionLost,
    Error,
}

// ---------------------------------------------------------------- eventos

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "type")]
pub enum Event {
    #[serde(rename = "sample")]
    Sample(Sample),
    #[serde(rename = "navigation")]
    Navigation(Navigation),
    #[serde(rename = "gc")]
    Gc(Gc),
    #[serde(rename = "action")]
    Action(Action),
    #[serde(rename = "status")]
    Status(StatusEvent),
    #[serde(rename = "dropped")]
    Dropped(Dropped),
}

impl Event {
    /// Milissegundos desde o início da sessão.
    pub fn t(&self) -> f64 {
        match self {
            Self::Sample(e) => e.t,
            Self::Navigation(e) => e.t,
            Self::Gc(e) => e.t,
            Self::Action(e) => e.t,
            Self::Status(e) => e.t,
            Self::Dropped(e) => e.t,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Sample {
    pub t: f64,
    #[serde(rename = "heapUsedMB", default)]
    pub heap_used_mb: Option<f64>,
    #[serde(rename = "heapTotalMB", default)]
    pub heap_total_mb: Option<f64>,
    #[serde(default)]
    pub nodes: Option<u64>,
    #[serde(default)]
    pub layout_count: Option<u64>,
    #[serde(default)]
    pub recalc_style_count: Option<u64>,
    #[serde(default)]
    pub long_tasks: Option<LongTasks>,
    #[serde(default)]
    pub frames: Option<Frames>,
    #[serde(default)]
    pub ws: Option<WsCounts>,
    #[serde(default)]
    pub price: Option<Price>,
    #[serde(default)]
    pub latency: Option<Latency>,
    #[serde(default)]
    pub watchers: Option<Watchers>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct LongTasks {
    pub count: u64,
    pub total_ms: f64,
    pub max_ms: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Frames {
    pub total: u64,
    pub dropped: u64,
    pub max_gap_ms: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WsCounts {
    pub messages: u64,
    pub opens: u64,
    pub closes: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Price {
    pub updates: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Latency {
    pub count: u64,
    pub p50: Option<f64>,
    pub p95: Option<f64>,
    pub max: Option<f64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Watchers {
    pub list: ListWatcher,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ListWatcher {
    pub updates: u64,
    pub rows: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Navigation {
    pub t: f64,
    pub url_host: String,
    pub url_path: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Gc {
    pub t: f64,
    pub force_gc_index: u8,
    #[serde(rename = "heapUsedMB", default)]
    pub heap_used_mb: Option<f64>,
    #[serde(default)]
    pub nodes: Option<u64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Action {
    pub t: f64,
    pub label: String,
    pub duration_ms: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct StatusEvent {
    pub t: f64,
    pub value: StatusValue,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusValue {
    SessionExpired,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Dropped {
    pub t: f64,
    pub count: u64,
}

// ---------------------------------------------------------------- aplicativo → extensão

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type")]
pub enum ServerMessage {
    #[serde(rename = "welcome", rename_all = "camelCase")]
    Welcome { v: u64, app_version: String, resume_token: String },
    #[serde(rename = "error")]
    Error { code: ErrorCode, message: String },
    #[serde(rename = "session.started", rename_all = "camelCase")]
    SessionStarted { session_id: String, started_at: String },
    #[serde(rename = "ack")]
    Ack {
        seq: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        duplicate: Option<bool>,
    },
    #[serde(rename = "report.ready", rename_all = "camelCase")]
    ReportReady { session_id: String, status: String },
}

impl ServerMessage {
    pub fn error(code: ErrorCode) -> Self {
        Self::Error { code, message: code.message().to_string() }
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("mensagem do servidor sempre serializa")
    }
}

// ---------------------------------------------------------------- leitura e validação

/// Lê e valida uma mensagem da extensão. Qualquer problema vira um erro opaco.
pub fn parse_client_message(text: &str) -> Result<ClientMessage, ProtocolError> {
    let value: Value = serde_json::from_str(text).map_err(|_| invalida("desconhecida"))?;
    let tipo = value.get("type").and_then(Value::as_str).map(tipo_conhecido).unwrap_or("desconhecida");
    if tipo == "desconhecida" {
        return Err(invalida(tipo));
    }
    // A versão vem antes do esquema estrito: um `hello` de outra versão pode ter campos novos.
    if tipo == "hello" {
        match value.get("v").and_then(Value::as_u64) {
            Some(PROTOCOL_VERSION) => {}
            Some(_) => return Err(ProtocolError { code: ErrorCode::ProtocolMismatch, message_type: tipo }),
            None => return Err(invalida(tipo)),
        }
    }
    let msg: ClientMessage = serde_json::from_value(value).map_err(|_| invalida(tipo))?;
    msg.validar().map_err(|_| invalida(tipo))?;
    Ok(msg)
}

type Validacao = Result<(), ()>;

fn ok_if(cond: bool) -> Validacao {
    if cond { Ok(()) } else { Err(()) }
}

fn finito(n: f64) -> bool {
    n.is_finite() && n >= 0.0
}

fn opcional(n: Option<f64>) -> bool {
    n.map_or(true, finito)
}

/// Comprimento em caracteres, não em bytes: rótulos com acento ou travessão têm mais bytes.
fn tamanho_entre(s: &str, min: usize, max: usize) -> bool {
    let n = s.chars().count();
    n >= min && n <= max
}

fn sem_controle(s: &str) -> bool {
    !s.chars().any(char::is_control)
}

pub fn host_valido(host: &str) -> bool {
    if host.is_empty() || host.len() > 253 {
        return false;
    }
    host.split('.').all(|rotulo| {
        let b = rotulo.as_bytes();
        !b.is_empty()
            && b.len() <= 63
            && b[0] != b'-'
            && b[b.len() - 1] != b'-'
            && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'-')
    })
}

pub fn caminho_valido(path: &str) -> bool {
    path.starts_with('/')
        && tamanho_entre(path, 1, 200)
        && !path.contains(['?', '#'])
        && sem_controle(path)
}

fn rotulo_valido(label: &str, min: usize) -> bool {
    tamanho_entre(label, min, 80) && !label.contains(['<', '>']) && sem_controle(label)
}

impl ClientMessage {
    fn validar(&self) -> Validacao {
        match self {
            Self::Hello(h) => {
                ok_if(tamanho_entre(&h.pairing_code, 1, 32) && sem_controle(&h.pairing_code))?;
                ok_if(tamanho_entre(&h.extension_version, 1, 32) && sem_controle(&h.extension_version))?;
                if let Some(r) = &h.resume {
                    ok_if(tamanho_entre(&r.session_id, 1, 64) && sem_controle(&r.session_id))?;
                    ok_if(tamanho_entre(&r.resume_token, 1, 128) && sem_controle(&r.resume_token))?;
                }
                Ok(())
            }
            Self::SessionStart(s) => {
                ok_if(host_valido(&s.host))?;
                ok_if(caminho_valido(&s.url_path))?;
                ok_if(rotulo_valido(&s.label, 0))?;
                ok_if(tamanho_entre(&s.config.price_selector, 0, 200) && sem_controle(&s.config.price_selector))?;
                if let Some(f) = &s.config.ws_url_filter {
                    ok_if(tamanho_entre(f, 0, 200) && sem_controle(f))?;
                }
                ok_if((500..=10_000).contains(&s.config.sample_interval_ms))
            }
            Self::Batch(b) => {
                ok_if((1..=MAX_BATCH_EVENTS).contains(&b.events.len()))?;
                b.events.iter().try_for_each(Event::validar)
            }
            Self::SessionStop(_) => Ok(()),
        }
    }
}

impl Event {
    fn validar(&self) -> Validacao {
        match self {
            Self::Sample(s) => {
                ok_if(finito(s.t) && opcional(s.heap_used_mb) && opcional(s.heap_total_mb))?;
                if let Some(l) = &s.long_tasks {
                    ok_if(finito(l.total_ms) && finito(l.max_ms))?;
                }
                if let Some(f) = &s.frames {
                    ok_if(finito(f.max_gap_ms))?;
                }
                if let Some(l) = &s.latency {
                    ok_if(opcional(l.p50) && opcional(l.p95) && opcional(l.max))?;
                }
                Ok(())
            }
            Self::Navigation(n) => ok_if(finito(n.t) && host_valido(&n.url_host) && caminho_valido(&n.url_path)),
            Self::Gc(g) => ok_if(finito(g.t) && (1..=3).contains(&g.force_gc_index) && opcional(g.heap_used_mb)),
            Self::Action(a) => ok_if(finito(a.t) && finito(a.duration_ms) && rotulo_valido(&a.label, 1)),
            Self::Status(s) => ok_if(finito(s.t)),
            Self::Dropped(d) => ok_if(finito(d.t) && d.count >= 1),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::PathBuf;

    const ARQUIVOS_DE_ENTRADA: [&str; 5] = ["hello", "session.start", "batch", "session.stop", "desconhecidas"];

    fn pasta() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fixtures/protocol")
    }

    fn ler(nome: &str) -> Value {
        let caminho = pasta().join(format!("{nome}.json"));
        let texto = std::fs::read_to_string(&caminho).unwrap_or_else(|_| panic!("fixture ausente: {nome}"));
        serde_json::from_str(&texto).unwrap_or_else(|_| panic!("fixture com JSON inválido: {nome}"))
    }

    fn casos(arquivo: &str, lado: &str) -> Vec<Value> {
        ler(arquivo)[lado].as_array().cloned().unwrap_or_default()
    }

    fn texto(v: &Value) -> String {
        serde_json::to_string(v).unwrap()
    }

    /// Ponteiros JSON de todos os objetos e de todas as folhas (números, textos) da mensagem.
    fn ponteiros(v: &Value, atual: String, objetos: &mut Vec<String>, folhas: &mut Vec<String>) {
        match v {
            Value::Object(m) => {
                objetos.push(atual.clone());
                for (k, x) in m {
                    let chave = k.replace('~', "~0").replace('/', "~1");
                    ponteiros(x, format!("{atual}/{chave}"), objetos, folhas);
                }
            }
            Value::Array(a) => {
                for (i, x) in a.iter().enumerate() {
                    ponteiros(x, format!("{atual}/{i}"), objetos, folhas);
                }
            }
            Value::Number(_) | Value::String(_) => folhas.push(atual),
            _ => {}
        }
    }

    #[test]
    fn protocol_fixtures_existem_e_nao_estao_vazias() {
        for nome in ARQUIVOS_DE_ENTRADA {
            let invalidas = casos(nome, "invalid");
            assert!(!invalidas.is_empty(), "{nome}: sem casos inválidos");
            if nome != "desconhecidas" {
                assert!(!casos(nome, "valid").is_empty(), "{nome}: sem casos válidos");
            }
        }
        assert!(!ler("servidor")["messages"].as_array().unwrap().is_empty());
    }

    #[test]
    fn protocol_aceita_todas_as_mensagens_validas() {
        let mut total = 0;
        for nome in ARQUIVOS_DE_ENTRADA {
            for caso in casos(nome, "valid") {
                let r = parse_client_message(&texto(&caso["message"]));
                assert!(r.is_ok(), "{nome} / {}: deveria ser aceita", caso["name"]);
                total += 1;
            }
        }
        assert!(total >= 20, "poucos casos válidos lidos: {total}");
    }

    #[test]
    fn protocol_recusa_todas_as_mensagens_invalidas_com_o_codigo_esperado() {
        let mut total = 0;
        for nome in ARQUIVOS_DE_ENTRADA {
            for caso in casos(nome, "invalid") {
                let esperado = caso["code"].as_str().unwrap();
                match parse_client_message(&texto(&caso["message"])) {
                    Ok(_) => panic!("{nome} / {}: deveria ser recusada", caso["name"]),
                    Err(e) => assert_eq!(e.code.as_str(), esperado, "{nome} / {}", caso["name"]),
                }
                total += 1;
            }
        }
        assert!(total >= 60, "poucos casos inválidos lidos: {total}");
    }

    #[test]
    fn protocol_recusa_campo_extra_em_cada_nivel() {
        let mut niveis = 0;
        for nome in ARQUIVOS_DE_ENTRADA {
            for caso in casos(nome, "valid") {
                let original = &caso["message"];
                let (mut objetos, mut folhas) = (vec![], vec![]);
                ponteiros(original, String::new(), &mut objetos, &mut folhas);
                for p in objetos {
                    let mut copia = original.clone();
                    copia.pointer_mut(&p).unwrap().as_object_mut().unwrap().insert("extra".into(), json!(1));
                    let r = parse_client_message(&texto(&copia));
                    assert!(r.is_err(), "{nome} / {}: campo extra em '{p}' foi aceito", caso["name"]);
                    niveis += 1;
                }
            }
        }
        assert!(niveis >= 80, "poucos níveis testados: {niveis}");
    }

    #[test]
    fn protocol_recusa_tipo_errado_e_numero_negativo_em_cada_campo() {
        let mut campos = 0;
        for nome in ARQUIVOS_DE_ENTRADA {
            for caso in casos(nome, "valid") {
                let original = &caso["message"];
                let (mut objetos, mut folhas) = (vec![], vec![]);
                ponteiros(original, String::new(), &mut objetos, &mut folhas);
                for p in folhas {
                    if p.ends_with("/type") {
                        continue;
                    }
                    let trocas: Vec<Value> = if original.pointer(&p).unwrap().is_number() {
                        vec![json!("texto"), json!(-1)]
                    } else {
                        vec![json!(1), json!(true)]
                    };
                    for nova in trocas {
                        let mut copia = original.clone();
                        *copia.pointer_mut(&p).unwrap() = nova.clone();
                        let r = parse_client_message(&texto(&copia));
                        assert!(r.is_err(), "{nome} / {}: '{p}' = {nova} foi aceito", caso["name"]);
                        campos += 1;
                    }
                }
            }
        }
        assert!(campos >= 200, "poucos campos testados: {campos}");
    }

    #[test]
    fn protocol_erro_nao_carrega_conteudo_da_mensagem() {
        let segredo = "123.456.789-09";
        let casos_ruins = [
            json!({"type":"batch","seq":1,"events":[{"type":"sample","t":1,"nodes":segredo}]}),
            json!({"type":"batch","seq":1,"events":[{"type":"sample","t":1,"saldo":segredo}]}),
            json!({"type":"hello","v":1,"pairingCode":segredo,"extensionVersion":"1","extra":segredo}),
            json!({"type":segredo}),
        ];
        for c in casos_ruins {
            let e = parse_client_message(&texto(&c)).unwrap_err();
            let saida = format!("{e:?} {} {}", e.code.as_str(), e.code.message());
            assert!(!saida.contains(segredo) && !saida.contains("saldo"), "vazou: {saida}");
        }
        assert!(parse_client_message(&format!("não é json {segredo}")).is_err());
    }

    #[test]
    fn protocol_versao_diferente_vence_o_esquema_estrito() {
        let e = parse_client_message(r#"{"type":"hello","v":2,"campoNovo":true}"#).unwrap_err();
        assert_eq!(e.code, ErrorCode::ProtocolMismatch);
        let e = parse_client_message(r#"{"type":"hello","v":1,"campoNovo":true}"#).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidMessage);
    }

    #[test]
    fn protocol_rotulo_conta_caracteres_e_nao_bytes() {
        // 80 travessões ocupam 240 bytes, mas são 80 caracteres: válido.
        let rotulo = "—".repeat(80);
        let m = json!({"type":"session.start","host":"a.com","urlPath":"/","label":rotulo,
            "config":{"priceSelector":"","wsUrlFilter":null,"sampleIntervalMs":1000}});
        assert!(parse_client_message(&texto(&m)).is_ok());
        let m = json!({"type":"session.start","host":"a.com","urlPath":"/","label":"—".repeat(81),
            "config":{"priceSelector":"","wsUrlFilter":null,"sampleIntervalMs":1000}});
        assert!(parse_client_message(&texto(&m)).is_err());
    }

    #[test]
    fn protocol_mensagens_do_servidor_batem_com_as_fixtures() {
        let esperadas = [
            ServerMessage::Welcome { v: 1, app_version: "0.2.0".into(), resume_token: "b7c9e1f2".into() },
            ServerMessage::error(ErrorCode::PairingInvalid),
            ServerMessage::error(ErrorCode::InvalidMessage),
            ServerMessage::SessionStarted {
                session_id: "3f2a9c1e-5b7d-4e21-9a10-0c6f7d8e9a11".into(),
                started_at: "2026-12-13T14:00:00.000Z".into(),
            },
            ServerMessage::Ack { seq: 12, duplicate: None },
            ServerMessage::Ack { seq: 12, duplicate: Some(true) },
            ServerMessage::ReportReady {
                session_id: "3f2a9c1e-5b7d-4e21-9a10-0c6f7d8e9a11".into(),
                status: "done".into(),
            },
        ];
        let fixtures = ler("servidor")["messages"].as_array().unwrap().clone();
        assert_eq!(fixtures.len(), esperadas.len());
        for (f, e) in fixtures.iter().zip(esperadas.iter()) {
            let gerado: Value = serde_json::from_str(&e.to_json()).unwrap();
            assert_eq!(gerado, f["message"], "{}", f["name"]);
        }
    }
}
