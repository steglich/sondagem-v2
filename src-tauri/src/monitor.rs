//! Núcleo do monitoramento: pareamento, servidor e avisos. Não importa `tauri`; a camada
//! de comandos só repassa o que está aqui (design D9).

use crate::clock::{Clock, RelogioSistema};
use crate::ingest::{Ingest, Motivo, Registro, RegistroStderr};
use crate::pairing::Pairing;
use crate::store::Store;
use crate::server::{self, origem_da_extensao, ServerConfig, ServerEvent, ServerHandle, StartError, EXTENSION_ID, PORTA_PADRAO};
use serde::Serialize;
use std::io;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::broadcast;

const ARQUIVO_CONFIG: &str = "settings.json";
const PORTA_MINIMA: u64 = 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Aviso {
    pub codigo: String,
    pub mensagem: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub versao: String,
    pub porta: u16,
    pub escutando: bool,
    pub extensao_conectada: bool,
    pub avisos: Vec<Aviso>,
}

pub struct Monitor {
    versao: String,
    porta: u16,
    pairing: Arc<Pairing>,
    ingest: Arc<Ingest>,
    servidor: Option<ServerHandle>,
    avisos: Vec<Aviso>,
    eventos: broadcast::Sender<ServerEvent>,
}

/// Lê a porta de `settings.json` (`{ "porta": 47823 }`). Ausente: porta padrão, sem aviso.
/// Ilegível ou fora de 1024–65535: porta padrão e um aviso.
fn ler_porta(dir: &Path) -> (u16, Option<Aviso>) {
    let caminho = dir.join(ARQUIVO_CONFIG);
    let Ok(texto) = std::fs::read_to_string(&caminho) else {
        return (PORTA_PADRAO, None);
    };
    let invalido = |motivo: &str| {
        (
            PORTA_PADRAO,
            Some(Aviso {
                codigo: "configuracao_invalida".into(),
                mensagem: format!(
                    "{motivo} em {}. Usando a porta padrão {PORTA_PADRAO}; corrija o campo \"porta\" (entre {PORTA_MINIMA} e 65535).",
                    caminho.display()
                ),
            }),
        )
    };
    let Ok(valor) = serde_json::from_str::<serde_json::Value>(&texto) else {
        return invalido("O arquivo de configuração não é um JSON válido");
    };
    match valor.get("porta") {
        None => (PORTA_PADRAO, None),
        Some(p) => match p.as_u64() {
            Some(n) if (PORTA_MINIMA..=65535).contains(&n) => (n as u16, None),
            _ => invalido("A porta configurada é inválida"),
        },
    }
}

impl Monitor {
    /// Sobe o pareamento e o servidor. Porta ocupada ou configuração ruim viram avisos:
    /// o aplicativo continua aberto para o usuário ver a mensagem.
    pub async fn iniciar(dir: &Path, versao: &str) -> io::Result<Self> {
        Self::iniciar_com(dir, versao, Arc::new(RelogioSistema), Arc::new(RegistroStderr)).await
    }

    /// Como `iniciar`, com relógio e destino do log escolhidos (os testes injetam os seus).
    pub async fn iniciar_com(
        dir: &Path,
        versao: &str,
        relogio: Arc<dyn Clock>,
        registro: Arc<dyn Registro>,
    ) -> io::Result<Self> {
        let pairing = Arc::new(Pairing::carregar(dir)?);
        let ingest = Arc::new(Ingest::novo(Store::abrir(&dir.join("monitor"))?, relogio, registro));
        let (porta, aviso_config) = ler_porta(dir);
        let mut avisos: Vec<Aviso> = aviso_config.into_iter().collect();
        // Antes de abrir a porta: nenhuma sessão nova disputa com a recuperação.
        avisos.extend(ingest.recuperar().into_iter().map(|mensagem| Aviso { codigo: "recuperacao".into(), mensagem }));
        let (eventos, _) = broadcast::channel(64);

        let mut config = ServerConfig::nova(origem_da_extensao(EXTENSION_ID), versao.to_string());
        config.porta = porta;
        let servidor = match server::iniciar(config, pairing.clone(), ingest.clone(), eventos.clone()).await {
            Ok(s) => Some(s),
            Err(StartError::PortaOcupada(p)) => {
                avisos.push(Aviso {
                    codigo: "porta_ocupada".into(),
                    mensagem: format!(
                        "A porta {p} já está em uso por outro programa, então a extensão não consegue conectar. \
                         Para trocar a porta, edite {} (campo \"porta\") e reinicie o aplicativo.",
                        dir.join(ARQUIVO_CONFIG).display()
                    ),
                });
                None
            }
            Err(StartError::Outro(e)) => {
                avisos.push(Aviso {
                    codigo: "servidor_indisponivel".into(),
                    mensagem: format!("Não foi possível abrir o servidor local ({:?}).", e.kind()),
                });
                None
            }
        };
        Ok(Self { versao: versao.to_string(), porta, pairing, ingest, servidor, avisos, eventos })
    }

    pub fn status(&self) -> Status {
        Status {
            versao: self.versao.clone(),
            porta: self.porta,
            escutando: self.servidor.is_some(),
            extensao_conectada: self.servidor.as_ref().is_some_and(|s| s.conexoes() > 0),
            avisos: self.avisos.clone(),
        }
    }

    pub fn pairing(&self) -> &Arc<Pairing> {
        &self.pairing
    }

    pub fn ingest(&self) -> &Arc<Ingest> {
        &self.ingest
    }

    /// Gera um código novo. Antes, encerra com relatório todas as sessões abertas (mesmo as
    /// sem conexão); depois o pareamento avança e as conexões existentes caem.
    pub fn regenerar_codigo(&self) -> io::Result<String> {
        self.ingest.encerrar_todas(Motivo::PairingRegenerated);
        self.pairing.regenerar()
    }

    pub fn assinar(&self) -> broadcast::Receiver<ServerEvent> {
        self.eventos.subscribe()
    }

    /// Porta em que o servidor escuta de fato (útil nos testes, com porta livre).
    pub fn porta_efetiva(&self) -> Option<u16> {
        self.servidor.as_ref().map(ServerHandle::porta)
    }
}

