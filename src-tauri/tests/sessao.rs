//! Sessão de ponta a ponta pelo WebSocket (etapa 3.3): gravação, `ack`, `report.ready` e a
//! regeneração do código encerrando as sessões abertas. O núcleo sobe sem janela.

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use sondagem_lib::clock::RelogioSistema;
use sondagem_lib::ingest::{Registro, RegistroStderr};
use sondagem_lib::monitor::Monitor;
use sondagem_lib::server::{origem_da_extensao, EXTENSION_ID};
use sondagem_lib::store::{SessionId, StatusSessao};
use std::net::TcpListener;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

struct Ambiente {
    monitor: Monitor,
    dir: tempfile::TempDir,
    porta: u16,
}

async fn subir() -> Ambiente {
    let dir = tempfile::tempdir().unwrap();
    let porta = {
        let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        l.local_addr().unwrap().port()
    };
    std::fs::write(dir.path().join("settings.json"), format!(r#"{{ "porta": {porta} }}"#)).unwrap();
    let registro: Arc<dyn Registro> = Arc::new(RegistroStderr);
    let monitor = Monitor::iniciar_com(dir.path(), "0.0.1", Arc::new(RelogioSistema), registro).await.unwrap();
    assert!(monitor.status().escutando, "o servidor deveria estar de pé");
    Ambiente { monitor, dir, porta }
}

async fn proxima(ws: &mut Ws) -> Option<Value> {
    loop {
        match tokio::time::timeout(Duration::from_secs(5), ws.next()).await {
            Ok(Some(Ok(Message::Text(t)))) => return serde_json::from_str(t.as_str()).ok(),
            Ok(Some(Ok(Message::Ping(_) | Message::Pong(_)))) => continue,
            _ => return None,
        }
    }
}

async fn enviar(ws: &mut Ws, v: Value) {
    ws.send(Message::Text(v.to_string().into())).await.unwrap();
}

async fn conectar(amb: &Ambiente) -> Ws {
    let mut req = format!("ws://127.0.0.1:{}/monitor", amb.porta).into_client_request().unwrap();
    req.headers_mut().insert("Origin", HeaderValue::from_str(&origem_da_extensao(EXTENSION_ID)).unwrap());
    let (mut ws, _) = connect_async(req).await.unwrap();
    let hello = json!({"type":"hello","v":1,"pairingCode":amb.monitor.pairing().codigo(),"extensionVersion":"0.2.0"});
    enviar(&mut ws, hello).await;
    assert_eq!(proxima(&mut ws).await.unwrap()["type"], "welcome");
    ws
}

async fn abrir_sessao(ws: &mut Ws) -> SessionId {
    enviar(ws, json!({"type":"session.start","host":"www.exemplo.com.br","urlPath":"/cotacoes","label":"sessão de teste",
        "config":{"priceSelector":".p","wsUrlFilter":null,"sampleIntervalMs":1000}})).await;
    let r = proxima(ws).await.unwrap();
    assert_eq!(r["type"], "session.started");
    SessionId::parse(r["sessionId"].as_str().unwrap()).unwrap()
}

fn lote(seq: u64, de: u64, n: u64) -> Value {
    let eventos: Vec<Value> = (de..de + n).map(|i| json!({"type":"sample","t": i as f64 * 1000.0})).collect();
    json!({"type":"batch","seq":seq,"events":eventos})
}

fn linhas(pasta: &Path, id: SessionId) -> usize {
    std::fs::read_to_string(pasta.join("monitor").join(format!("{id}.jsonl"))).unwrap().lines().count()
}

#[tokio::test]
async fn cento_e_vinte_amostras_em_lotes_geram_relatorio_e_arquivos() {
    let amb = subir().await;
    let mut ws = conectar(&amb).await;
    let id = abrir_sessao(&mut ws).await;

    enviar(&mut ws, lote(1, 0, 60)).await;
    assert_eq!(proxima(&mut ws).await.unwrap(), json!({"type":"ack","seq":1}));
    assert_eq!(linhas(amb.dir.path(), id), 60, "o lote deve estar no disco quando o ack chega");

    // Reenvio do lote 1 no meio do caminho: duplicata, sem gravar de novo.
    enviar(&mut ws, lote(1, 0, 60)).await;
    assert_eq!(proxima(&mut ws).await.unwrap(), json!({"type":"ack","seq":1,"duplicate":true}));
    assert_eq!(linhas(amb.dir.path(), id), 60);

    enviar(&mut ws, lote(2, 60, 60)).await;
    assert_eq!(proxima(&mut ws).await.unwrap(), json!({"type":"ack","seq":2}));

    enviar(&mut ws, json!({"type":"session.stop","reason":"user"})).await;
    let pronto = proxima(&mut ws).await.unwrap();
    assert_eq!(pronto, json!({"type":"report.ready","sessionId":id.to_string(),"status":"done"}));

    // O disco tem as 120 linhas, o meta encerrado e o relatório.
    assert_eq!(linhas(amb.dir.path(), id), 120);
    let store = amb.monitor.ingest().store();
    assert_eq!(store.ler_meta(id).unwrap().status, StatusSessao::Done);
    let rel = store.ler_relatorio(id).unwrap();
    assert_eq!(rel["eventCounts"]["sample"], 120);
    assert_eq!(rel["status"], "done");
    assert_eq!(rel["partial"], false);
    assert_eq!(rel["host"], "www.exemplo.com.br");
    assert_eq!(amb.monitor.ingest().sessoes_abertas(), 0);
}

#[tokio::test]
async fn regenerar_o_codigo_encerra_as_sessoes_abertas_com_e_sem_conexao() {
    let amb = subir().await;
    let antigo = amb.monitor.pairing().codigo();

    // Sessão A: conexão viva. Sessão B: a conexão caiu sem `session.stop`.
    let mut viva = conectar(&amb).await;
    let a = abrir_sessao(&mut viva).await;
    enviar(&mut viva, lote(1, 0, 10)).await;
    assert_eq!(proxima(&mut viva).await.unwrap()["type"], "ack");

    let mut caida = conectar(&amb).await;
    let b = abrir_sessao(&mut caida).await;
    enviar(&mut caida, lote(1, 0, 5)).await;
    assert_eq!(proxima(&mut caida).await.unwrap()["type"], "ack");
    caida.close(None).await.unwrap();
    assert_eq!(amb.monitor.ingest().sessoes_abertas(), 2);

    let novo = amb.monitor.regenerar_codigo().unwrap();
    assert_ne!(novo, antigo);

    let store = amb.monitor.ingest().store();
    for (id, esperadas) in [(a, 10), (b, 5)] {
        let meta = store.ler_meta(id).unwrap();
        assert_eq!(meta.status, StatusSessao::Done);
        assert_eq!(meta.end_reason.as_deref(), Some("pairing_regenerated"));
        assert_eq!(store.ler_relatorio(id).unwrap()["eventCounts"]["sample"], esperadas);
    }
    assert_eq!(amb.monitor.ingest().sessoes_abertas(), 0);
    // A conexão viva foi derrubada; a extensão só volta com o código novo.
    assert!(proxima(&mut viva).await.is_none());
}

#[tokio::test]
async fn sessao_aberta_sem_stop_continua_aberta_ate_alguem_encerrar() {
    let amb = subir().await;
    let mut ws = conectar(&amb).await;
    let id = abrir_sessao(&mut ws).await;
    ws.close(None).await.unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    // A queda da conexão não encerra a sessão: ela espera a retomada (etapa 9).
    assert_eq!(amb.monitor.ingest().store().ler_meta(id).unwrap().status, StatusSessao::Open);
}
