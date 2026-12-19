import { inspectExports, compareExports, exportExceptions } from './engine.mjs';
self.addEventListener('message', ({data: {id, action, payload}}) => {
  try {
    let result;
    if (action === 'inspect') result = inspectExports(payload.kraken, payload.koinly);
    else if (action === 'compare') result = compareExports(payload.kraken, payload.koinly, payload.scope);
    else if (action === 'download') result = exportExceptions(payload);
    else throw new Error('Unknown comparison action.');
    self.postMessage({id, result});
  } catch (error) {
    self.postMessage({id, error: error instanceof Error ? error.message : 'The comparison failed.'});
  }
});
