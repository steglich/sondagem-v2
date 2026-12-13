//! Servidor WebSocket local (design D9). Não importa `tauri`: recebe a configuração, o
//! pareamento e um canal de avisos, para os testes subirem o servidor sem janela.

use crate::ingest::{Conexao, Ingest};
use crate::pairing::Pairing;
use crate::protocol::{parse_client_message, ClientMessage, ErrorCode, ServerMessage, MAX_MESSAGE_BYTES, PROTOCOL_VERSION};
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use rand::rngs::OsRng;
use rand::RngCore;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast;
use tokio::task::JoinHandle;

pub const PORTA_PADRAO: u16 = 47823;
pub const PRAZO_HELLO: Duration = Duration::from_secs(10);
pub const ATRASO_ERRO: Duration = Duration::from_secs(1);

/// ID da extensão, derivado da chave fixa de `extension/manifest.json` (conferido por um
/// teste da extensão: `extension/tests/identidade.test.js`).
pub const EXTENSION_ID: &str = "nndpnaifflgjcbdkehbdbnacbedehepc";

pub fn origem_da_extensao(id: &str) -> String {
    format!("chrome-extension://{id}")
}

#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub porta: u16,
    pub origem_permitida: String,
    pub versao_do_app: String,
    pub prazo_hello: Duration,
    pub atraso_erro: Duration,
}

impl ServerConfig {
    pub fn nova(origem_permitida: String, versao_do_app: String) -> Self {
        Self { porta: PORTA_PADRAO, origem_permitida, versao_do_app, prazo_hello: PRAZO_HELLO, atraso_erro: ATRASO_ERRO }
    }
}

/// Avisos para a interface (a camada Tauri os repassa como eventos).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServerEvent {
    ExtensaoConectada,
    ExtensaoDesconectada,
}

#[derive(Debug)]
pub enum StartError {
    PortaOcupada(u16),
    Outro(std::io::Error),
}

struct Shared {
    config: ServerConfig,
    pairing: Arc<Pairing>,
    ingest: Arc<Ingest>,
    eventos: broadcast::Sender<ServerEvent>,
    conexoes: AtomicUsize,
}

pub struct ServerHandle {
    pub endereco: SocketAddr,
    shared: Arc<Shared>,
    tarefa: JoinHandle<()>,
}

impl ServerHandle {
    pub fn porta(&self) -> u16 {
        self.endereco.port()
    }

    /// Conexões autorizadas (depois do `welcome`) neste momento.
    pub fn conexoes(&self) -> usize {
        self.shared.conexoes.load(Ordering::SeqCst)
    }

    pub fn parar(&self) {
        self.tarefa.abort();
    }
}

impl Drop for ServerHandle {
    fn drop(&mut self) {
        self.tarefa.abort();
    }
}

pub async fn iniciar(
    config: ServerConfig,
    pairing: Arc<Pairing>,
    ingest: Arc<Ingest>,
    eventos: broadcast::Sender<ServerEvent>,
) -> Result<ServerHandle, StartError> {
    // Só a interface local: nunca `0.0.0.0`.
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, config.porta)).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::AddrInUse {
            StartError::PortaOcupada(config.porta)
        } else {
            StartError::Outro(e)
        }
    })?;
    let endereco = listener.local_addr().map_err(StartError::Outro)?;
    let shared = Arc::new(Shared { config, pairing, ingest, eventos, conexoes: AtomicUsize::new(0) });
    let app = Router::new().route("/monitor", get(upgrade)).with_state(shared.clone());
    let tarefa = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    Ok(ServerHandle { endereco, shared, tarefa })
}

async fn upgrade(State(shared): State<Arc<Shared>>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    // Comparação exata, antes do upgrade. Sem cabeçalho ou outra origem: 403.
    let origem = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());
    if origem != Some(shared.config.origem_permitida.as_str()) {
        return (StatusCode::FORBIDDEN, "origem não autorizada").into_response();
    }
    ws.max_message_size(MAX_MESSAGE_BYTES)
        .max_frame_size(MAX_MESSAGE_BYTES)
        .on_upgrade(move |socket| conexao(socket, shared))
}

async fn enviar(socket: &mut WebSocket, msg: &ServerMessage) -> bool {
    socket.send(Message::Text(msg.to_json().into())).await.is_ok()
}

async fn fechar(socket: &mut WebSocket, codigo: u16) {
    let _ = socket.send(Message::Close(Some(CloseFrame { code: codigo, reason: "".into() }))).await;
}

fn token_de_retomada() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

async fn conexao(mut socket: WebSocket, shared: Arc<Shared>) {
    // Assinatura antes de validar o código: uma regeneração durante o `hello` também derruba.
    let mut geracao = shared.pairing.assinar();
    geracao.borrow_and_update();

    // 1. O `hello` precisa chegar no prazo e ser a primeira mensagem.
    let primeira = tokio::time::timeout(shared.config.prazo_hello, socket.recv()).await;
    let texto = match primeira {
        Ok(Some(Ok(Message::Text(t)))) => t,
        _ => return fechar(&mut socket, 1008).await,
    };
    let hello = match parse_client_message(texto.as_str()) {
        Ok(ClientMessage::Hello(h)) => h,
        Ok(_) => return fechar(&mut socket, 1008).await,
        Err(e) => {
            enviar(&mut socket, &ServerMessage::error(e.code)).await;
            return fechar(&mut socket, 1008).await;
        }
    };

    // 2. Código de pareamento. Atraso em cada erro: força bruta local fica inviável.
    if !shared.pairing.confere(&hello.pairing_code) {
        tokio::time::sleep(shared.config.atraso_erro).await;
        enviar(&mut socket, &ServerMessage::error(ErrorCode::PairingInvalid)).await;
        return fechar(&mut socket, 1008).await;
    }
    if hello.resume.is_some() {
        // A retomada de sessão é da etapa 9; até lá nenhuma sessão existe.
        enviar(&mut socket, &ServerMessage::error(ErrorCode::SessionNotFound)).await;
        return fechar(&mut socket, 1008).await;
    }

    let welcome = ServerMessage::Welcome {
        v: PROTOCOL_VERSION,
        app_version: shared.config.versao_do_app.clone(),
        resume_token: token_de_retomada(),
    };
    if !enviar(&mut socket, &welcome).await {
        return;
    }
    shared.conexoes.fetch_add(1, Ordering::SeqCst);
    let _ = shared.eventos.send(ServerEvent::ExtensaoConectada);

    // 3. Conexão autorizada: lê até fechar ou até o código ser regenerado.
    let mut sessao = Conexao::default();
    loop {
        tokio::select! {
            _ = geracao.changed() => {
                fechar(&mut socket, 1008).await;
                break;
            }
            recebida = socket.recv() => match recebida {
                Some(Ok(Message::Text(t))) => {
                    let resposta = shared.ingest.processar(&mut sessao, t.as_str());
                    for m in &resposta.mensagens {
                        enviar(&mut socket, m).await;
                    }
                    if resposta.fechar {
                        fechar(&mut socket, 1008).await;
                        break;
                    }
                }
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                Some(Ok(_)) => {} // ping/pong e binário: ignorados
            }
        }
    }
    shared.conexoes.fetch_sub(1, Ordering::SeqCst);
    let _ = shared.eventos.send(ServerEvent::ExtensaoDesconectada);
}
