import load from './load.js';
import leak from './leak.js';
import brokerStartup from './broker/startup.js';
import brokerSavedSession from './broker/saved-session.js';
import brokerStreaming from './broker/streaming.js';
import brokerBook from './broker/book.js';

// A ordem das chaves é a ordem de execução.
export const SCENARIOS = {
  load,
  leak,
  'broker-startup': brokerStartup,
  'broker-saved-session': brokerSavedSession,
  'broker-streaming': brokerStreaming,
  'broker-book': brokerBook,
};
