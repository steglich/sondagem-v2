// Do estado da extensão ao que o popup mostra: texto, botões e avisos. Função pura.

export const TEXTO = {
  sem_pareamento: 'Digite o código de pareamento nas opções da extensão.',
  parado: 'Abra o site que quer medir e clique em Iniciar.',
  conectando: 'Conectando ao Sondagem…',
  acao_marcada: 'Execute a ação na página e clique em Concluir.',
  parando: 'Encerrando a sessão…',
};

const formatoNumero = new Intl.NumberFormat('pt-BR');

export function formatarTempo(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const dois = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${dois(m)}:${dois(s)}` : `${dois(m)}:${dois(s)}`;
}

export function formatarEventos(n) {
  const v = Math.max(0, Math.floor(Number(n) || 0));
  return `${formatoNumero.format(v)} ${v === 1 ? 'evento enviado' : 'eventos enviados'}`;
}

const botao = (id, rotulo, extra = {}) => ({ id, rotulo, ...extra });

/**
 * `estado`: `{ fase, tempoMs, eventosEnviados, mensagem, avisos }`, com `fase` em
 * `sem_pareamento | parado | conectando | coletando | acao_marcada | erro`.
 * `recursos` liga as ações que dependem de etapas futuras (marcar ação e forçar coleta).
 */
export function mapearPopup(estado, recursos = { acao: true, gc: true }) {
  const avisos = estado.avisos ?? [];
  switch (estado.fase) {
    case 'sem_pareamento':
      return { texto: TEXTO.sem_pareamento, botoes: [botao('abrir_opcoes', 'Abrir opções')], avisos };
    case 'parado':
      return { texto: TEXTO.parado, botoes: [botao('iniciar', 'Iniciar monitoramento')], avisos };
    case 'conectando':
      return { texto: TEXTO.conectando, botoes: [], avisos };
    case 'parando':
      return { texto: TEXTO.parando, botoes: [], avisos };
    case 'coletando':
      return {
        texto: `Coletando há ${formatarTempo(estado.tempoMs)} · ${formatarEventos(estado.eventosEnviados)}`,
        botoes: [
          botao('marcar_acao', 'Marcar ação', { desabilitado: !recursos.acao }),
          botao('forcar_coleta', 'Forçar coleta', { desabilitado: !recursos.gc }),
          botao('parar', 'Parar'),
        ],
        avisos,
      };
    case 'acao_marcada':
      return {
        texto: TEXTO.acao_marcada,
        botoes: [botao('concluir_acao', 'Concluir ação'), botao('cancelar_acao', 'Cancelar')],
        avisos,
      };
    case 'erro':
      // Tudo já foi desfeito quando o erro aparece: só resta tentar de novo.
      return { texto: estado.mensagem ?? 'Algo deu errado.', botoes: [botao('iniciar', 'Tentar de novo')], avisos };
    default:
      throw new Error(`fase desconhecida: ${estado.fase}`);
  }
}
