export class CancelledError extends Error {
  constructor() {
    super('Execução cancelada.');
    this.name = 'CancelledError';
  }
}

export class SessionExpiredError extends Error {
  constructor() {
    super('Sessão expirada.');
    this.name = 'SessionExpiredError';
  }
}

export function throwIfAborted(signal) {
  if (signal.aborted) throw new CancelledError();
}

// Espera `ms`; rejeita com CancelledError assim que o sinal for abortado.
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new CancelledError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CancelledError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
