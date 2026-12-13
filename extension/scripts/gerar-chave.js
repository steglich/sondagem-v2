// Gera uma chave nova para o manifest (só quando o ID precisar mudar de propósito).
// Imprime a chave pública e o ID. A chave privada é descartada: carregar a extensão sem
// compactação não a usa. Depois, troque `EXTENSION_ID` em src-tauri/src/server.rs.
import { generateKeyPairSync } from 'node:crypto';
import { idDaChave } from './extension-id.js';

const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const chave = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
console.log(JSON.stringify({ key: chave, id: idDaChave(chave) }, null, 2));
