/// <reference types="astro/client" />

declare namespace Env {
  interface UserEnv {
    SESSION_SECRET?: string;
    ADMIN_EMAIL?: string;
    ADMIN_PASSWORD?: string;
  }
  interface Platform {
    CMS_KV?: import('@cloudflare/workers-types').KVNamespace;
  }
}
