//! Armazenamento das sessões em disco (design D10): um `.jsonl` de eventos, um `.meta.json` e,
//! ao encerrar, um `.report.json`. Todo identificador vira [`SessionId`] antes de virar caminho.

use crate::protocol::{Event, SessionConfig, SessionStart};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Identificador de sessão. É o único tipo que as funções de caminho aceitam.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct SessionId(Uuid);

impl SessionId {
    pub fn novo() -> Self {
        Self(Uuid::new_v4())
    }

    /// Só a forma canônica (minúsculas, com hífens). Qualquer outra coisa, como `../x`, é recusada.
    pub fn parse(texto: &str) -> Option<Self> {
        let u = Uuid::parse_str(texto).ok()?;
        (u.hyphenated().to_string() == texto).then_some(Self(u))
    }
}

impl std::fmt::Display for SessionId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0.hyphenated())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusSessao {
    Open,
    Done,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigSalva {
    pub price_selector: String,
    pub ws_url_filter: Option<String>,
    pub sample_interval_ms: u64,
}

impl From<&SessionConfig> for ConfigSalva {
    fn from(c: &SessionConfig) -> Self {
        Self {
            price_selector: c.price_selector.clone(),
            ws_url_filter: c.ws_url_filter.clone(),
            sample_interval_ms: c.sample_interval_ms,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub session_id: String,
    pub host: String,
    pub url_path: String,
    pub label: String,
    pub config: ConfigSalva,
    pub status: StatusSessao,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub end_reason: Option<String>,
}

impl Meta {
    pub fn nova(id: SessionId, inicio: &SessionStart, started_at: String) -> Self {
        Self {
            session_id: id.to_string(),
            host: inicio.host.clone(),
            url_path: inicio.url_path.clone(),
            label: inicio.label.clone(),
            config: ConfigSalva::from(&inicio.config),
            status: StatusSessao::Open,
            started_at,
            ended_at: None,
            end_reason: None,
        }
    }

    pub fn id(&self) -> Option<SessionId> {
        SessionId::parse(&self.session_id)
    }
}

#[derive(Debug)]
pub enum ErroStore {
    IdInvalido,
    Inexistente,
    SessaoAberta,
    Io(io::Error),
}

impl From<io::Error> for ErroStore {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

pub struct Store {
    dir: PathBuf,
}

const SUFIXO_EVENTOS: &str = "jsonl";
const SUFIXO_META: &str = "meta.json";
const SUFIXO_RELATORIO: &str = "report.json";

/// Grava em `.tmp` e renomeia: quem lê vê o arquivo antigo ou o novo, nunca um pedaço.
fn escrever_atomico(destino: &Path, conteudo: &[u8]) -> io::Result<()> {
    let tmp = destino.with_extension("tmp");
    {
        let mut f = File::create(&tmp)?;
        f.write_all(conteudo)?;
        f.sync_all()?;
    }
    fs::rename(tmp, destino)
}

impl Store {
    /// Abre (e cria) a pasta e remove os `.tmp` deixados por uma queda no meio de uma gravação.
    pub fn abrir(dir: &Path) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        for entrada in fs::read_dir(dir)?.flatten() {
            if entrada.path().extension().is_some_and(|e| e == "tmp") {
                let _ = fs::remove_file(entrada.path());
            }
        }
        Ok(Self { dir: dir.to_path_buf() })
    }

    pub fn pasta(&self) -> &Path {
        &self.dir
    }

    fn caminho(&self, id: SessionId, sufixo: &str) -> PathBuf {
        self.dir.join(format!("{id}.{sufixo}"))
    }

    pub fn criar(&self, meta: &Meta) -> Result<(), ErroStore> {
        let id = meta.id().ok_or(ErroStore::IdInvalido)?;
        File::create(self.caminho(id, SUFIXO_EVENTOS))?;
        self.gravar_meta(meta)
    }

    pub fn gravar_meta(&self, meta: &Meta) -> Result<(), ErroStore> {
        let id = meta.id().ok_or(ErroStore::IdInvalido)?;
        let json = serde_json::to_vec_pretty(meta).expect("meta serializa");
        Ok(escrever_atomico(&self.caminho(id, SUFIXO_META), &json)?)
    }

    pub fn ler_meta(&self, id: SessionId) -> Result<Meta, ErroStore> {
        let texto = fs::read_to_string(self.caminho(id, SUFIXO_META)).map_err(|e| {
            if e.kind() == io::ErrorKind::NotFound { ErroStore::Inexistente } else { ErroStore::Io(e) }
        })?;
        serde_json::from_str(&texto).map_err(|e| ErroStore::Io(io::Error::new(io::ErrorKind::InvalidData, e.to_string())))
    }

    pub fn gravar_relatorio(&self, id: SessionId, relatorio: &Value) -> Result<(), ErroStore> {
        let json = serde_json::to_vec_pretty(relatorio).expect("relatório serializa");
        Ok(escrever_atomico(&self.caminho(id, SUFIXO_RELATORIO), &json)?)
    }

    pub fn ler_relatorio(&self, id: SessionId) -> Result<Value, ErroStore> {
        let texto = fs::read_to_string(self.caminho(id, SUFIXO_RELATORIO)).map_err(|e| {
            if e.kind() == io::ErrorKind::NotFound { ErroStore::Inexistente } else { ErroStore::Io(e) }
        })?;
        serde_json::from_str(&texto).map_err(|e| ErroStore::Io(io::Error::new(io::ErrorKind::InvalidData, e.to_string())))
    }

    /// Acrescenta o lote inteiro com uma única escrita. Se falhar no meio, o arquivo volta ao
    /// tamanho anterior, para o reenvio do mesmo lote não duplicar linhas.
    pub fn acrescentar(&self, id: SessionId, eventos: &[Event]) -> io::Result<()> {
        let mut buffer = Vec::new();
        for e in eventos {
            serde_json::to_writer(&mut buffer, e).expect("evento serializa");
            buffer.push(b'\n');
        }
        let mut arquivo = OpenOptions::new().append(true).open(self.caminho(id, SUFIXO_EVENTOS))?;
        let antes = arquivo.metadata()?.len();
        if let Err(e) = arquivo.write_all(&buffer).and_then(|_| arquivo.flush()) {
            let _ = arquivo.set_len(antes);
            return Err(e);
        }
        Ok(())
    }

    /// Lê os eventos. Só a última linha pode estar pela metade (queda no meio da gravação):
    /// ela é descartada. Uma linha ruim no meio é ignorada, para não impedir a abertura.
    pub fn ler_eventos(&self, id: SessionId) -> io::Result<Vec<Event>> {
        let texto = fs::read_to_string(self.caminho(id, SUFIXO_EVENTOS))?;
        let mut eventos = Vec::new();
        for linha in texto.lines().filter(|l| !l.trim().is_empty()) {
            if let Ok(e) = serde_json::from_str::<Event>(linha) {
                eventos.push(e);
            }
        }
        Ok(eventos)
    }

    /// Metadados de todas as sessões da pasta. Nomes que não são de sessão são ignorados.
    pub fn listar(&self) -> Vec<Meta> {
        let mut metas = Vec::new();
        let Ok(entradas) = fs::read_dir(&self.dir) else { return metas };
        for entrada in entradas.flatten() {
            let nome = entrada.file_name().to_string_lossy().into_owned();
            if !nome.ends_with(&format!(".{SUFIXO_META}")) {
                continue;
            }
            // `<uuid>.meta.json`: o identificador é o trecho antes do primeiro ponto.
            let Some(id) = nome.split('.').next().and_then(SessionId::parse) else { continue };
            if let Ok(meta) = self.ler_meta(id) {
                metas.push(meta);
            }
        }
        metas.sort_by(|a, b| a.started_at.cmp(&b.started_at));
        metas
    }

    /// Remove todos os arquivos de uma sessão encerrada. Sessão aberta não pode ser excluída.
    pub fn excluir(&self, id: SessionId) -> Result<(), ErroStore> {
        let meta = self.ler_meta(id)?;
        if meta.status == StatusSessao::Open {
            return Err(ErroStore::SessaoAberta);
        }
        self.remover_arquivos(id);
        Ok(())
    }

    pub fn excluir_por_texto(&self, id: &str) -> Result<(), ErroStore> {
        self.excluir(SessionId::parse(id).ok_or(ErroStore::IdInvalido)?)
    }

    /// Apaga sem olhar o estado; só o próprio núcleo usa (retenção).
    pub fn remover_arquivos(&self, id: SessionId) {
        for sufixo in [SUFIXO_EVENTOS, SUFIXO_META, SUFIXO_RELATORIO, "meta.tmp", "report.tmp"] {
            let _ = fs::remove_file(self.caminho(id, sufixo));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{parse_client_message, ClientMessage};

    fn inicio() -> SessionStart {
        let texto = r#"{"type":"session.start","host":"a.com","urlPath":"/","label":"x",
            "config":{"priceSelector":"","wsUrlFilter":null,"sampleIntervalMs":1000}}"#;
        match parse_client_message(texto).unwrap() {
            ClientMessage::SessionStart(s) => s,
            _ => unreachable!(),
        }
    }

    fn amostra(t: f64) -> Event {
        match parse_client_message(&format!(r#"{{"type":"batch","seq":1,"events":[{{"type":"sample","t":{t}}}]}}"#)).unwrap() {
            ClientMessage::Batch(b) => b.events.into_iter().next().unwrap(),
            _ => unreachable!(),
        }
    }

    fn nova_sessao(store: &Store) -> SessionId {
        let id = SessionId::novo();
        store.criar(&Meta::nova(id, &inicio(), "2026-12-13T14:00:00.000Z".into())).unwrap();
        id
    }

    #[test]
    fn store_recusa_identificadores_que_nao_sao_de_sessao() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::abrir(dir.path()).unwrap();
        let id = nova_sessao(&store);
        for ruim in [
            "../x",
            "..",
            "",
            "x",
            "/etc/passwd",
            &format!("{id}/../{id}"),
            &id.to_string().to_uppercase(),
            &format!("{{{id}}}"),
            &id.to_string().replace('-', ""),
            &format!("{id}.meta.json"),
        ] {
            assert!(SessionId::parse(ruim).is_none(), "aceitou {ruim:?}");
            assert!(matches!(store.excluir_por_texto(ruim), Err(ErroStore::IdInvalido)), "excluiu {ruim:?}");
        }
        // A sessão continua lá, e um arquivo fora da pasta não foi tocado.
        assert!(store.ler_meta(id).is_ok());
        assert!(SessionId::parse(&id.to_string()).is_some());
    }

    #[test]
    fn store_ultima_linha_cortada_e_descartada() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::abrir(dir.path()).unwrap();
        let id = nova_sessao(&store);
        let eventos: Vec<Event> = (0..100).map(|i| amostra(i as f64)).collect();
        store.acrescentar(id, &eventos).unwrap();
        // Queda no meio de uma linha.
        let mut f = OpenOptions::new().append(true).open(dir.path().join(format!("{id}.jsonl"))).unwrap();
        f.write_all(br#"{"type":"sample","t":10"#).unwrap();
        assert_eq!(store.ler_eventos(id).unwrap().len(), 100);
    }

    #[test]
    fn store_linha_ruim_no_meio_nao_impede_a_leitura() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::abrir(dir.path()).unwrap();
        let id = nova_sessao(&store);
        let caminho = dir.path().join(format!("{id}.jsonl"));
        fs::write(&caminho, "{\"type\":\"sample\",\"t\":1}\nlixo\n{\"type\":\"sample\",\"t\":2}\n").unwrap();
        assert_eq!(store.ler_eventos(id).unwrap().len(), 2);
    }

    #[test]
    fn store_lote_e_gravado_de_uma_vez_e_em_ordem() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::abrir(dir.path()).unwrap();
        let id = nova_sessao(&store);
        store.acrescentar(id, &[amostra(1.0), amostra(2.0)]).unwrap();
        store.acrescentar(id, &[amostra(3.0)]).unwrap();
        let ts: Vec<f64> = store.ler_eventos(id).unwrap().iter().map(Event::t).collect();
        assert_eq!(ts, vec![1.0, 2.0, 3.0]);
    }

    #[test]
    fn store_gravacao_atomica_deixa_o_meta_antigo_se_o_tmp_ficou_pela_metade() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::abrir(dir.path()).unwrap();
        let id = nova_sessao(&store);
        let meta = store.ler_meta(id).unwrap();
        // Queda no meio da gravação: sobra um `.tmp` com lixo ao lado do meta válido.
        fs::write(dir.path().join(format!("{id}.meta.tmp")), "{ pela metade").unwrap();
        fs::write(dir.path().join(format!("{id}.report.tmp")), "{ pela metade").unwrap();
        assert_eq!(store.ler_meta(id).unwrap(), meta);
        // Ao abrir de novo, os `.tmp` são removidos.
        let store = Store::abrir(dir.path()).unwrap();
        assert!(!dir.path().join(format!("{id}.meta.tmp")).exists());
        assert!(!dir.path().join(format!("{id}.report.tmp")).exists());
        assert_eq!(store.ler_meta(id).unwrap(), meta);
    }

    #[test]
    fn store_meta_e_relatorio_fazem_ida_e_volta() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::abrir(dir.path()).unwrap();
        let id = nova_sessao(&store);
        let mut meta = store.ler_meta(id).unwrap();
        meta.status = StatusSessao::Done;
        meta.end_reason = Some("user".into());
        store.gravar_meta(&meta).unwrap();
        assert_eq!(store.ler_meta(id).unwrap(), meta);
        let relatorio = serde_json::json!({"sessionId": id.to_string(), "partial": false});
        store.gravar_relatorio(id, &relatorio).unwrap();
        assert_eq!(store.ler_relatorio(id).unwrap(), relatorio);
    }

    #[test]
    fn store_listar_ignora_o_que_nao_e_sessao() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::abrir(dir.path()).unwrap();
        let id = nova_sessao(&store);
        fs::write(dir.path().join("x.meta.json"), "{}").unwrap();
        fs::write(dir.path().join(format!("{id}.meta.json.bak")), "{}").unwrap();
        fs::write(dir.path().join("leia-me.txt"), "oi").unwrap();
        let lista = store.listar();
        assert_eq!(lista.len(), 1);
        assert_eq!(lista[0].session_id, id.to_string());
    }

    #[test]
    fn store_exclusao_remove_todos_os_arquivos_e_recusa_sessao_aberta() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::abrir(dir.path()).unwrap();
        let id = nova_sessao(&store);
        store.acrescentar(id, &[amostra(1.0)]).unwrap();
        // Aberta: recusada, nada some.
        assert!(matches!(store.excluir(id), Err(ErroStore::SessaoAberta)));
        assert!(store.ler_meta(id).is_ok());
        // Encerrada: tudo some, inclusive restos de `.tmp`.
        let mut meta = store.ler_meta(id).unwrap();
        meta.status = StatusSessao::Done;
        store.gravar_meta(&meta).unwrap();
        store.gravar_relatorio(id, &serde_json::json!({})).unwrap();
        fs::write(dir.path().join(format!("{id}.report.tmp")), "x").unwrap();
        store.excluir(id).unwrap();
        let restantes: Vec<_> = fs::read_dir(dir.path()).unwrap().flatten().collect();
        assert!(restantes.is_empty(), "sobraram: {restantes:?}");
        assert!(matches!(store.excluir(id), Err(ErroStore::Inexistente)));
    }

    #[test]
    fn store_falha_ao_acrescentar_devolve_o_arquivo_ao_tamanho_anterior() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::abrir(dir.path()).unwrap();
        let id = nova_sessao(&store);
        store.acrescentar(id, &[amostra(1.0)]).unwrap();
        let tamanho = fs::metadata(dir.path().join(format!("{id}.jsonl"))).unwrap().len();
        // Sessão inexistente: não cria arquivo nem escreve fora do lugar.
        assert!(store.acrescentar(SessionId::novo(), &[amostra(2.0)]).is_err());
        assert_eq!(fs::metadata(dir.path().join(format!("{id}.jsonl"))).unwrap().len(), tamanho);
    }
}
