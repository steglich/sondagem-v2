//! Código de pareamento (design D15): 8 caracteres de um alfabeto de 31, no formato `XXXX-XXXX`.
//!
//! O código fica em texto na pasta de dados, porque precisa ser exibido. A comparação é em
//! tempo constante. Ele nunca é escrito em log.

use rand::rngs::OsRng;
use rand::Rng;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use subtle::ConstantTimeEq;
use tokio::sync::watch;

/// A–Z sem I, L e O, mais 2–9 (sem 0 e 1): 31 símbolos.
pub const ALFABETO: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const ARQUIVO: &str = "pairing.json";

pub struct Pairing {
    arquivo: PathBuf,
    codigo: Mutex<String>,
    /// Número da geração do código; sobe a cada regeneração para o servidor derrubar conexões.
    geracao: watch::Sender<u64>,
}

pub fn gerar_codigo() -> String {
    let mut rng = OsRng;
    let mut c = String::with_capacity(9);
    for i in 0..8 {
        if i == 4 {
            c.push('-');
        }
        // `gen_range` sorteia de forma uniforme (sem viés de módulo).
        c.push(ALFABETO[rng.gen_range(0..ALFABETO.len())] as char);
    }
    c
}

pub fn formato_valido(codigo: &str) -> bool {
    let b = codigo.as_bytes();
    b.len() == 9 && b[4] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || ALFABETO.contains(c))
}

fn gravar(arquivo: &Path, codigo: &str) -> io::Result<()> {
    let tmp = arquivo.with_extension("tmp");
    {
        let mut f = fs::File::create(&tmp)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            f.set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        f.write_all(serde_json::json!({ "code": codigo }).to_string().as_bytes())?;
        f.sync_all()?;
    }
    fs::rename(tmp, arquivo)
}

impl Pairing {
    /// Lê o código guardado ou cria um novo (primeiro uso, ou arquivo ilegível).
    pub fn carregar(dir: &Path) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let arquivo = dir.join(ARQUIVO);
        let existente = fs::read_to_string(&arquivo)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v["code"].as_str().map(str::to_string));
        let codigo = match existente {
            Some(c) if formato_valido(&c) => c,
            _ => {
                let novo = gerar_codigo();
                gravar(&arquivo, &novo)?;
                novo
            }
        };
        let (geracao, _) = watch::channel(0);
        Ok(Self { arquivo, codigo: Mutex::new(codigo), geracao })
    }

    pub fn codigo(&self) -> String {
        self.codigo.lock().unwrap().clone()
    }

    /// Compara em tempo constante. Tamanho diferente já dá falso.
    pub fn confere(&self, candidato: &str) -> bool {
        let atual = self.codigo.lock().unwrap();
        atual.as_bytes().ct_eq(candidato.as_bytes()).into()
    }

    /// Cria um código novo, invalida o anterior e avisa quem escuta `assinar()`.
    pub fn regenerar(&self) -> io::Result<String> {
        let mut atual = self.codigo.lock().unwrap();
        let novo = gerar_codigo();
        gravar(&self.arquivo, &novo)?;
        *atual = novo.clone();
        drop(atual);
        self.geracao.send_modify(|g| *g += 1);
        Ok(novo)
    }

    pub fn assinar(&self) -> watch::Receiver<u64> {
        self.geracao.subscribe()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn codigo_no_arquivo(dir: &Path) -> String {
        let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(dir.join(ARQUIVO)).unwrap()).unwrap();
        v["code"].as_str().unwrap().to_string()
    }

    #[test]
    fn pairing_formato_xxxx_xxxx_sem_caracteres_ambiguos() {
        for _ in 0..2000 {
            let c = gerar_codigo();
            assert!(formato_valido(&c), "formato: {c}");
            assert!(!c.chars().any(|ch| "01ILO".contains(ch)), "ambíguo: {c}");
        }
        assert_eq!(ALFABETO.len(), 31);
    }

    #[test]
    fn pairing_formato_recusa_o_que_nao_e_codigo() {
        for ruim in ["", "ABCD-EFG", "ABCDEFGHJ", "abcd-efgh", "ABCD-EFG0", "ABCD EFGH", "ABCD-EFGHI"] {
            assert!(!formato_valido(ruim), "{ruim}");
        }
    }

    #[test]
    fn pairing_gera_codigos_diferentes() {
        let a = gerar_codigo();
        assert!((0..20).any(|_| gerar_codigo() != a));
    }

    #[test]
    fn pairing_primeiro_uso_cria_o_arquivo_e_reinicio_mantem_o_codigo() {
        let dir = tempfile::tempdir().unwrap();
        let p1 = Pairing::carregar(dir.path()).unwrap();
        let c1 = p1.codigo();
        assert!(formato_valido(&c1));
        assert_eq!(codigo_no_arquivo(dir.path()), c1);
        let p2 = Pairing::carregar(dir.path()).unwrap();
        assert_eq!(p2.codigo(), c1);
    }

    #[test]
    fn pairing_arquivo_corrompido_gera_codigo_novo() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(ARQUIVO), "lixo").unwrap();
        let p = Pairing::carregar(dir.path()).unwrap();
        assert!(formato_valido(&p.codigo()));
        assert_eq!(codigo_no_arquivo(dir.path()), p.codigo());
    }

    #[test]
    fn pairing_confere_so_o_codigo_exato() {
        let dir = tempfile::tempdir().unwrap();
        let p = Pairing::carregar(dir.path()).unwrap();
        let c = p.codigo();
        assert!(p.confere(&c));
        for errado in [String::new(), c.to_lowercase(), format!("{c} "), c[..8].to_string(), "AAAA-AAAA".into()] {
            assert!(!p.confere(&errado), "aceitou {errado:?}");
        }
    }

    #[test]
    fn pairing_regenerar_invalida_o_anterior_persiste_e_avisa() {
        let dir = tempfile::tempdir().unwrap();
        let p = Pairing::carregar(dir.path()).unwrap();
        let antigo = p.codigo();
        let mut rx = p.assinar();
        assert_eq!(*rx.borrow_and_update(), 0);
        let novo = p.regenerar().unwrap();
        assert_ne!(novo, antigo);
        assert!(!p.confere(&antigo));
        assert!(p.confere(&novo));
        assert!(rx.has_changed().unwrap());
        assert_eq!(*rx.borrow_and_update(), 1);
        assert_eq!(Pairing::carregar(dir.path()).unwrap().codigo(), novo);
    }

    #[cfg(unix)]
    #[test]
    fn pairing_arquivo_so_o_dono_le() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        Pairing::carregar(dir.path()).unwrap();
        let modo = fs::metadata(dir.path().join(ARQUIVO)).unwrap().permissions().mode();
        assert_eq!(modo & 0o077, 0);
    }
}
