//! Testes de conexão do servidor local, sem janela (etapa 2): origem, pareamento, versão e prazos.

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use sondagem_lib::clock::RelogioSistema;
use sondagem_lib::ingest::{Ingest, RegistroStderr};
use sondagem_lib::pairing::Pairing;
use sondagem_lib::store::Store;
use sondagem_lib::server::{self, ServerConfig, ServerEvent, ServerHandle, ATRASO_ERRO, PRAZO_HELLO};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio::sync::broadcast;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

const ORIGEM: &str = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

struct Ambiente {
    servidor: ServerHandle,
    pairing: Arc<Pairing>,
    eventos: broadcast::Receiver<ServerEvent>,
    _dir: tempfile::TempDir,
}

async fn subir(prazo_hello: Duration) -> Ambiente {
    let dir = tempfile::tempdir().unwrap();
    let pairing = Arc::new(Pairing::carregar(dir.path()).unwrap());
    let ingest = Arc::new(Ingest::novo(
        Store::abrir(&dir.path().join("monitor")).unwrap(),
        Arc::new(RelogioSistema),
        Arc::new(RegistroStderr),
    ));
    let (tx, eventos) = broadcast::channel(16);
    let mut config = ServerConfig::nova(ORIGEM.to_string(), "9.9.9".to_string());
    config.porta = 0; // porta livre: nunca a 47823
    config.prazo_hello = prazo_hello;
    let servidor = server::iniciar(config, pairing.clone(), ingest, tx).await.unwrap();
    Ambiente { servidor, pairing, eventos, _dir: dir }
}

async fn conectar(amb: &Ambiente, origem: Option<&str>) -> Result<Ws, WsError> {
    let mut req = format!("ws://127.0.0.1:{}/monitor", amb.servidor.porta()).into_client_request().unwrap();
    if let Some(o) = origem {
        req.headers_mut().insert("Origin", HeaderValue::from_str(o).unwrap());
    }
    connect_async(req).await.map(|(ws, _)| ws)
}

fn hello(codigo: &str, v: u64) -> Message {
    Message::Text(json!({"type":"hello","v":v,"pairingCode":codigo,"extensionVersion":"0.2.0"}).to_string().into())
}

/// Próxima mensagem de texto como JSON; `None` se a conexão fechou (ou não respondeu em 5 s).
async fn proxima(ws: &mut Ws) -> Option<Value> {
    loop {
        match tokio::time::timeout(Duration::from_secs(5), ws.next()).await {
            Ok(Some(Ok(Message::Text(t)))) => return serde_json::from_str(t.as_str()).ok(),
            Ok(Some(Ok(Message::Ping(_) | Message::Pong(_)))) => continue,
            _ => return None,
        }
    }
}

async fn conectar_e_parear(amb: &Ambiente) -> Ws {
    let mut ws = conectar(amb, Some(ORIGEM)).await.unwrap();
    ws.send(hello(&amb.pairing.codigo(), 1)).await.unwrap();
    assert_eq!(proxima(&mut ws).await.unwrap()["type"], "welcome");
    ws
}

async fn espera_fechar(ws: &mut Ws) {
    assert!(proxima(ws).await.is_none(), "a conexão deveria ter sido fechada");
}

async fn espera_conexoes(amb: &Ambiente, n: usize) {
    for _ in 0..100 {
        if amb.servidor.conexoes() == n {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("esperava {n} conexões, há {}", amb.servidor.conexoes());
}

fn status_http(r: Result<Ws, WsError>) -> u16 {
    match r {
        Err(WsError::Http(resp)) => resp.status().as_u16(),
        Err(e) => panic!("esperava resposta HTTP, veio erro {e}"),
        Ok(_) => panic!("a conexão não deveria ser aceita"),
    }
}

#[tokio::test]
async fn welcome_com_o_codigo_certo() {
    let amb = subir(PRAZO_HELLO).await;
    let mut ws = conectar(&amb, Some(ORIGEM)).await.unwrap();
    ws.send(hello(&amb.pairing.codigo(), 1)).await.unwrap();
    let r = proxima(&mut ws).await.unwrap();
    assert_eq!(r["type"], "welcome");
    assert_eq!(r["v"], 1);
    assert_eq!(r["appVersion"], "9.9.9");
    let token = r["resumeToken"].as_str().unwrap();
    assert_eq!(token.len(), 64);
    assert!(token.chars().all(|c| c.is_ascii_hexdigit()));
    espera_conexoes(&amb, 1).await;
}

#[tokio::test]
async fn pairing_invalid_depois_de_pelo_menos_um_segundo_e_fecha() {
    assert!(ATRASO_ERRO >= Duration::from_secs(1));
    let amb = subir(PRAZO_HELLO).await;
    let mut ws = conectar(&amb, Some(ORIGEM)).await.unwrap();
    let inicio = Instant::now();
    ws.send(hello("AAAA-AAAA", 1)).await.unwrap();
    let r = proxima(&mut ws).await.unwrap();
    assert!(inicio.elapsed() >= Duration::from_secs(1), "respondeu em {:?}", inicio.elapsed());
    assert_eq!(r["type"], "error");
    assert_eq!(r["code"], "pairing_invalid");
    espera_fechar(&mut ws).await;
    assert_eq!(amb.servidor.conexoes(), 0);
}

#[tokio::test]
async fn protocol_mismatch_com_versao_2() {
    let amb = subir(PRAZO_HELLO).await;
    let mut ws = conectar(&amb, Some(ORIGEM)).await.unwrap();
    ws.send(hello(&amb.pairing.codigo(), 2)).await.unwrap();
    let r = proxima(&mut ws).await.unwrap();
    assert_eq!(r["code"], "protocol_mismatch");
    espera_fechar(&mut ws).await;
}

#[tokio::test]
async fn outra_origem_recebe_403() {
    let amb = subir(PRAZO_HELLO).await;
    for origem in ["https://exemplo-broker.com.br", "http://127.0.0.1", "null"] {
        assert_eq!(status_http(conectar(&amb, Some(origem)).await), 403, "{origem}");
    }
}

#[tokio::test]
async fn outra_extensao_recebe_403() {
    let amb = subir(PRAZO_HELLO).await;
    let outra = "chrome-extension://ppppppppppppppppppppppppppppppp";
    assert_eq!(status_http(conectar(&amb, Some(outra)).await), 403);
    // Origem parecida (prefixo e sufixo) também não passa: a comparação é exata.
    let parecida = format!("{ORIGEM}.evil.com");
    assert_eq!(status_http(conectar(&amb, Some(&parecida)).await), 403);
    assert_eq!(status_http(conectar(&amb, Some(&format!("{ORIGEM}/"))).await), 403);
}

#[tokio::test]
async fn sem_origin_recebe_403() {
    let amb = subir(PRAZO_HELLO).await;
    assert_eq!(status_http(conectar(&amb, None).await), 403);
}

#[tokio::test]
async fn mensagem_antes_do_hello_fecha_a_conexao() {
    let mut amb = subir(PRAZO_HELLO).await;
    let mut ws = conectar(&amb, Some(ORIGEM)).await.unwrap();
    let lote = json!({"type":"batch","seq":1,"events":[{"type":"sample","t":1}]});
    ws.send(Message::Text(lote.to_string().into())).await.unwrap();
    espera_fechar(&mut ws).await;
    assert_eq!(amb.servidor.conexoes(), 0);
    assert!(amb.eventos.try_recv().is_err(), "nenhuma conexão autorizada deveria ser anunciada");
}

#[tokio::test]
async fn sem_hello_no_prazo_fecha_a_conexao() {
    let amb = subir(Duration::from_millis(300)).await;
    let mut ws = conectar(&amb, Some(ORIGEM)).await.unwrap();
    let inicio = Instant::now();
    espera_fechar(&mut ws).await;
    assert!(inicio.elapsed() < Duration::from_secs(3));
}

#[test]
fn prazo_padrao_do_hello_e_de_10_segundos() {
    assert_eq!(PRAZO_HELLO, Duration::from_secs(10));
    let cfg = ServerConfig::nova("x".into(), "1".into());
    assert_eq!(cfg.prazo_hello, Duration::from_secs(10));
    assert_eq!(cfg.porta, 47823);
}

#[tokio::test]
async fn mensagem_de_300_kb_derruba_a_conexao() {
    let amb = subir(PRAZO_HELLO).await;
    let mut ws = conectar_e_parear(&amb).await;
    ws.send(Message::Text("x".repeat(300 * 1024).into())).await.unwrap();
    espera_fechar(&mut ws).await;
    espera_conexoes(&amb, 0).await;
}

#[tokio::test]
async fn mensagem_invalida_depois_do_welcome_gera_erro_e_fecha() {
    let amb = subir(PRAZO_HELLO).await;
    let mut ws = conectar_e_parear(&amb).await;
    ws.send(Message::Text(json!({"type":"batch","seq":1,"events":[{"type":"sample","t":1,"saldo":"1"}]}).to_string().into()))
        .await
        .unwrap();
    assert_eq!(proxima(&mut ws).await.unwrap()["code"], "invalid_message");
    espera_fechar(&mut ws).await;
}

#[tokio::test]
async fn regenerar_o_codigo_derruba_a_conexao_e_invalida_o_antigo() {
    let amb = subir(PRAZO_HELLO).await;
    let antigo = amb.pairing.codigo();
    let mut ws = conectar_e_parear(&amb).await;
    espera_conexoes(&amb, 1).await;

    let novo = amb.pairing.regenerar().unwrap();
    espera_fechar(&mut ws).await;
    espera_conexoes(&amb, 0).await;

    let mut velho = conectar(&amb, Some(ORIGEM)).await.unwrap();
    velho.send(hello(&antigo, 1)).await.unwrap();
    assert_eq!(proxima(&mut velho).await.unwrap()["code"], "pairing_invalid");

    let mut ws2 = conectar(&amb, Some(ORIGEM)).await.unwrap();
    ws2.send(hello(&novo, 1)).await.unwrap();
    assert_eq!(proxima(&mut ws2).await.unwrap()["type"], "welcome");
}

#[tokio::test]
async fn conexao_e_desconexao_geram_avisos() {
    let mut amb = subir(PRAZO_HELLO).await;
    let mut ws = conectar_e_parear(&amb).await;
    assert_eq!(amb.eventos.recv().await.unwrap(), ServerEvent::ExtensaoConectada);
    ws.close(None).await.unwrap();
    assert_eq!(amb.eventos.recv().await.unwrap(), ServerEvent::ExtensaoDesconectada);
}

#[tokio::test]
async fn escuta_somente_em_127_0_0_1() {
    let amb = subir(PRAZO_HELLO).await;
    assert!(amb.servidor.endereco.ip().is_loopback());
    assert_eq!(amb.servidor.endereco.ip().to_string(), "127.0.0.1");
}
