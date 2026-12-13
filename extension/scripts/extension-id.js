// O ID de uma extensão do Chrome é derivado da chave pública do manifest: os 32 primeiros
// dígitos hexadecimais do SHA-256 da chave (DER), com 0–f trocados por a–p.
import { createHash } from 'node:crypto';

export function idDaChave(chaveBase64) {
  const der = Buffer.from(chaveBase64, 'base64');
  const hex = createHash('sha256').update(der).digest('hex').slice(0, 32);
  return [...hex].map((c) => String.fromCharCode('a'.charCodeAt(0) + parseInt(c, 16))).join('');
}
