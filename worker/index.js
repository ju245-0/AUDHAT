// Cloudflare Workers entry point (module worker). Bindings: DB (D1), ASSETS (the built front end), secret AUDHAT_TOKEN_PEPPER, optional vars AUDHAT_ORIGIN / AUDHAT_HSTS. See docs/d1_port_log.md.
import { createWorkerApp } from './app.js';
import { createD1Adapter } from './d1Adapter.js';

let app; // one app per isolate
export default {
  async fetch(request, env, ctx) {
    app ??= createWorkerApp({ db: createD1Adapter(env.DB), env, assets: env.ASSETS ?? null });
    return app.fetch(request, env, ctx);
  },
};
