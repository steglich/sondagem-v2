import load from './load.js';
import leak from './leak.js';
import brokerStartup from './broker/startup.js';
import brokerSavedSession from './broker/saved-session.js';
import brokerStreaming from './broker/streaming.js';
import brokerBook from './broker/book.js';
import brokerTickerSwitch from './broker/ticker-switch.js';
import brokerChartInterval from './broker/chart-interval.js';
import brokerSearch from './broker/search.js';
import brokerFavorites from './broker/favorites.js';
import brokerNavigation from './broker/navigation.js';
import brokerDetails from './broker/details.js';
import brokerBigList from './broker/big-list.js';
import brokerSortFilter from './broker/sort-filter.js';
import brokerNetworkDrop from './broker/network-drop.js';
import brokerResize from './broker/resize.js';

// A ordem das chaves é a ordem de execução.
export const SCENARIOS = {
  load,
  leak,
  'broker-startup': brokerStartup,
  'broker-saved-session': brokerSavedSession,
  'broker-streaming': brokerStreaming,
  'broker-book': brokerBook,
  'broker-ticker-switch': brokerTickerSwitch,
  'broker-chart-interval': brokerChartInterval,
  'broker-search': brokerSearch,
  'broker-favorites': brokerFavorites,
  'broker-navigation': brokerNavigation,
  'broker-details': brokerDetails,
  'broker-big-list': brokerBigList,
  'broker-sort-filter': brokerSortFilter,
  'broker-network-drop': brokerNetworkDrop,
  'broker-resize': brokerResize,
};
