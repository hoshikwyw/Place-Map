export interface Env {
  // Secrets - `wrangler secret put NAME`, or .dev.vars locally
  SUPABASE_URL: string
  SUPABASE_SERVICE_ROLE_KEY: string
  IMAGEKIT_URL_ENDPOINT: string
  TELEGRAM_BOT_TOKEN: string
  TELEGRAM_WEBHOOK_SECRET: string
  ADMIN_API_KEY: string

  // Plain vars from wrangler.toml
  DEFAULT_LANG: string
  SUPPORTED_LANGS: string
  /** The places' own zone, for "open now". Defaults to Asia/Yangon. */
  TIME_ZONE?: string
  /**
   * Stand-in for api.telegram.org, so the bot can be exercised end to end
   * without a bot token. Development only - never set in production.
   */
  TELEGRAM_API_BASE?: string

  /**
   * The public website's cache-refresh endpoint, e.g.
   * https://your-site.vercel.app/api/revalidate. After every write the API
   * calls it, so an edit in the dashboard reaches the site at once instead of
   * whenever its five-minute cache happens to be refreshed. Optional: unset,
   * the site catches up on its own, just later.
   */
  SITE_REVALIDATE_URL?: string
  /** Shared with the website's REVALIDATE_SECRET; sent as a bearer token. */
  SITE_REVALIDATE_SECRET?: string

  // Optional bindings
  CACHE?: KVNamespace
}

/** Hono context typing: `c.get('lang')` is set once by middleware per request. */
export type AppBindings = {
  Bindings: Env
  Variables: {
    lang: string
  }
}
