//! Privacidade (etapa 3.5): nada que a página possa ter colocado em campos extras, rótulos,
//! caminhos ou hosts inválidos chega a arquivo, log ou resposta de erro. Um controle positivo
//! (dados válidos) confirma que a varredura enxerga o que é gravado.

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use sondagem_lib::clock::RelogioSistema;
use sondagem_lib::ingest::Registro;
use sondagem_lib::monitor::Monitor;
use sondagem_lib::server::{origem_da_extensao, EXTENSION_ID};
use std::net::TcpListener;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

const CPF: &str = "123.456.789-09";
const SALDO: &str = "R$ 98.765,43";
const TOKEN: &str = "token-super-secreto-77";
const CAMINHO: &str = "/conta-privada";
const MARCADOR: &str = "marcador-visivel-xyz";
const SEGREDOS: [&str; 4] = [CPF, SALDO, TOKEN, CAMINHO];

#[derive(Default)]
struct Captura(Mutex<Vec<String>>);
impl Registro for Captura {
    fn linha(&self, texto: &str) {
        self.0.lock().unwrap().push(texto.to_string());
    }
}

async fn proxima(ws: &mut Ws) -> Option<String> {
    loop {
        match tokio::time::timeout(Duration::from_secs(3), ws.next()).await {
            Ok(Some(Ok(Message::Text(t)))) => return Some(t.to_string()),
            Ok(Some(Ok(Message::Ping(_) | Message::Pong(_)))) => continue,
            _ => return None,
        }
    }
}

async fn conectar(porta: u16, codigo: &str) -> Ws {
    let mut req = format!("ws://127.0.0.1:{porta}/monitor").into_client_request().unwrap();
    req.headers_mut().insert("Origin", HeaderValue::from_str(&origem_da_extensao(EXTENSION_ID)).unwrap());
    let (mut ws, _) = connect_async(req).await.unwrap();
    let hello = json!({"type":"hello","v":1,"pairingCode":codigo,"extensionVersion":"0.2.0"});
    ws.send(Message::Text(hello.to_string().into())).await.unwrap();
    proxima(&mut ws).await; // welcome
    ws
}

fn inicio(extra: impl FnOnce(&mut Value)) -> Value {
    let mut m = json!({"type":"session.start","host":"www.exemplo.com.br","urlPath":"/cotacoes","label":MARCADOR,
        "config":{"priceSelector":".p","wsUrlFilter":null,"sampleIntervalMs":1000}});
    extra(&mut m);
    m
}

fn lote(evento: Value) -> Value {
    json!({"type":"batch","seq":1,"events":[evento]})
}

/// Tudo o que o arquivo de dados tem, em texto, incluindo `.tmp`, `pairing.json` e `settings.json`.
fn tudo_em_disco(pasta: &Path) -> String {
    let mut texto = String::new();
    let mut pilha = vec![pasta.to_path_buf()];
    while let Some(p) = pilha.pop() {
        for e in std::fs::read_dir(&p).unwrap().flatten() {
            let caminho = e.path();
            if caminho.is_dir() {
                pilha.push(caminho);
            } else {
                texto.push_str(&caminho.file_name().unwrap().to_string_lossy());
                texto.push('\n');
                texto.push_str(&String::from_utf8_lossy(&std::fs::read(&caminho).unwrap()));
                texto.push('\n');
            }
        }
    }
    texto
}

#[tokio::test]
async fn nada_do_que_a_pagina_envia_de_invalido_chega_a_arquivo_log_ou_resposta() {
    let dir = tempfile::tempdir().unwrap();
    let porta = {
        let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        l.local_addr().unwrap().port()
    };
    std::fs::write(dir.path().join("settings.json"), format!(r#"{{ "porta": {porta} }}"#)).unwrap();
    let log = Arc::new(Captura::default());
    let monitor = Monitor::iniciar_com(dir.path(), "0.0.1", Arc::new(RelogioSistema), log.clone()).await.unwrap();
    assert!(monitor.status().escutando);
    let codigo = monitor.pairing().codigo();

    // Mensagens ruins que contêm segredos em campos extras, rótulos, caminhos e hosts inválidos.
    let apos_sessao = [
        lote(json!({"type":"sample","t":1,"saldo":SALDO})),
        lote(json!({"type":"sample","t":1,"nodes":CPF})),
        lote(json!({"type":"sample","t":1,"longTasks":{"count":1,"totalMs":1,"maxMs":1,"cpf":CPF}})),
        lote(json!({"type":"navigation","t":1,"urlHost":"www.exemplo.com.br","urlPath":format!("{CAMINHO}?token={TOKEN}")})),
        lote(json!({"type":"navigation","t":1,"urlHost":format!("conta {CPF}"),"urlPath":"/"})),
        lote(json!({"type":"action","t":1,"label":format!("<b>{SALDO}</b>"),"durationMs":1})),
        lote(json!({"type":"status","t":1,"value":format!("saldo {SALDO}")})),
        json!({"type":"session.stop","reason":CPF}),
        json!({"type":"session.start","segredo":TOKEN}),
    ];
    let antes_da_sessao = [
        inicio(|m| m["saldo"] = json!(SALDO)),
        inicio(|m| m["config"]["cpf"] = json!(CPF)),
        inicio(|m| m["host"] = json!(format!("cpf {CPF}"))),
        inicio(|m| m["urlPath"] = json!(format!("{CAMINHO}?cpf={CPF}&token={TOKEN}"))),
        inicio(|m| m["urlPath"] = json!(format!("{CAMINHO}#{TOKEN}"))),
        inicio(|m| m["label"] = json!(format!("<script>{CPF}</script>"))),
        json!({"type":"hello","v":1,"pairingCode":codigo,"extensionVersion":"1","extra":CPF}),
        json!({"type":CPF}),
    ];

    let mut respostas = String::new();
    for ruim in antes_da_sessao {
        let mut ws = conectar(porta, &codigo).await;
        ws.send(Message::Text(ruim.to_string().into())).await.unwrap();
        while let Some(r) = proxima(&mut ws).await {
            respostas.push_str(&r);
        }
    }
    for ruim in apos_sessao {
        let mut ws = conectar(porta, &codigo).await;
        ws.send(Message::Text(inicio(|_| {}).to_string().into())).await.unwrap();
        proxima(&mut ws).await; // session.started
        ws.send(Message::Text(ruim.to_string().into())).await.unwrap();
        while let Some(r) = proxima(&mut ws).await {
            respostas.push_str(&r);
        }
    }
    // Texto que nem é JSON, mensagem de 300 KB, e `hello` com código errado contendo segredo.
    for texto in [format!("não é json {CPF} {SALDO}"), format!("{CPF}{}", "x".repeat(300 * 1024))] {
        let mut ws = conectar(porta, &codigo).await;
        let _ = ws.send(Message::Text(texto.into())).await;
        while let Some(r) = proxima(&mut ws).await {
            respostas.push_str(&r);
        }
    }
    {
        let mut req = format!("ws://127.0.0.1:{porta}/monitor").into_client_request().unwrap();
        req.headers_mut().insert("Origin", HeaderValue::from_str(&origem_da_extensao(EXTENSION_ID)).unwrap());
        let (mut ws, _) = connect_async(req).await.unwrap();
        let hello = json!({"type":"hello","v":1,"pairingCode":format!("{CPF}-{TOKEN}"),"extensionVersion":"1"});
        ws.send(Message::Text(hello.to_string().into())).await.unwrap();
        while let Some(r) = proxima(&mut ws).await {
            respostas.push_str(&r);
        }
    }

    // Controle positivo: tráfego válido com marcador conhecido e encerramento normal.
    let mut ws = conectar(porta, &codigo).await;
    ws.send(Message::Text(inicio(|_| {}).to_string().into())).await.unwrap();
    proxima(&mut ws).await;
    ws.send(Message::Text(lote(json!({"type":"sample","t":1,"nodes":10})).to_string().into())).await.unwrap();
    assert!(proxima(&mut ws).await.unwrap().contains("ack"));
    ws.send(Message::Text(json!({"type":"session.stop","reason":"user"}).to_string().into())).await.unwrap();
    assert!(proxima(&mut ws).await.unwrap().contains("report.ready"));
    drop(ws);
    tokio::time::sleep(Duration::from_millis(300)).await;

    let disco = tudo_em_disco(dir.path());
    let log_texto = log.0.lock().unwrap().join("\n");

    // A varredura enxerga o que foi gravado: o marcador válido está em disco.
    assert!(disco.contains(MARCADOR), "controle positivo falhou: a varredura não vê os dados válidos");
    assert!(disco.contains("www.exemplo.com.br"));
    assert!(!respostas.is_empty(), "o teste deveria ter recebido respostas de erro");
    assert!(respostas.contains("invalid_message"));

    // Nenhum segredo em arquivo, log ou resposta; o log tampouco traz o código de pareamento.
    for segredo in SEGREDOS {
        assert!(!disco.contains(segredo), "segredo {segredo:?} apareceu em disco");
        assert!(!log_texto.contains(segredo), "segredo {segredo:?} apareceu no log");
        assert!(!respostas.contains(segredo), "segredo {segredo:?} apareceu numa resposta");
    }
    assert!(!log_texto.contains(&codigo), "o código de pareamento apareceu no log");
    assert!(!log_texto.contains(MARCADOR), "o rótulo apareceu no log");
    // Só sessões válidas foram criadas: 9 abertas pelo laço e 1 do controle. Nenhuma das
    // mensagens recusadas antes do `session.start` criou sessão.
    assert_eq!(monitor.ingest().store().listar().len(), 10);
}
