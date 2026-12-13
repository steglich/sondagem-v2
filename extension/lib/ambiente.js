// Funções do navegador que só funcionam com o `this` certo. `setTimeout` guardado num objeto e
// chamado como `timers.setTimeout(...)` lança "Illegal invocation" no navegador: aqui cada
// uma é chamada a partir do objeto global.

export function timersDoNavegador(global = globalThis) {
  return {
    setTimeout: (fn, ms) => global.setTimeout(fn, ms),
    clearTimeout: (id) => global.clearTimeout(id),
    setInterval: (fn, ms) => global.setInterval(fn, ms),
    clearInterval: (id) => global.clearInterval(id),
  };
}
