/**
 * Secrets. They are not listed in wrangler.jsonc, because `wrangler dev` then ignores
 * any that are optional.
 */
interface Env {
  /** At least 32 random characters. Opens the REST API. */
  API_TOKEN: string
  /** At least 32 random characters. Asked for when connecting an assistant. */
  OWNER_PASSWORD: string
  /** The channel pings go to. Anyone who knows it can read them. Without it, none are sent. */
  NTFY_TOPIC?: string
  /** An ntfy access token, so the sending limit is yours alone. */
  NTFY_TOKEN?: string
}
