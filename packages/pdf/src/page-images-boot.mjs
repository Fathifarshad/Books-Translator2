// Worker entry when running from TypeScript sources (dev server, tests): register tsx in this thread,
// then load the real worker. Production bundles start `page-images-worker.js` directly.
import { register } from 'tsx/esm/api';

register();
await import('./page-images-worker.ts');
