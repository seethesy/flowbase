// The one Node built-in the Worker uses (wrangler.jsonc turns on nodejs_compat);
// the Worker's types are Cloudflare's alone, so it is declared here.
declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
    run<R>(store: T, callback: () => R): R;
  }
}
