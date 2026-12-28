import { env } from 'cloudflare:workers'
import { OAuthProvider } from '@cloudflare/workers-oauth-provider'
import { Hono } from 'hono'
import { answer } from './http/answer'
import { api, OWNER_ID } from './http/api'
import { authorize } from './http/authorize'
import { handleMcp } from './mcp/server'
import { sendDuePings } from './pings/send'
import { Reminders } from './service/reminders'

const site = new Hono<{ Bindings: Env }>()
site.get('/health', (c) => c.json({ ok: true }))
site.route('/v1', api)
site.route('/p', answer)
site.route('/authorize', authorize as unknown as Hono<{ Bindings: Env }>)
site.notFound((c) => c.json({ error: 'Not found' }, 404))

/** Only requests with a valid token for /mcp get here. */
const mcp = {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { userId } = ctx.props as { userId: string }
    return handleMcp(request, new Reminders(env.DB, userId, 'assistant'))
  },
}

const provider = new OAuthProvider<Env>({
  apiRoute: '/mcp',
  apiHandler: mcp,
  defaultHandler: { fetch: (request, env, ctx) => site.fetch(request, env, ctx) },
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/oauth/token',
  scopesSupported: ['reminders', 'offline_access'],
  requiredScopes: ['reminders'],
  resourceMetadata: {
    resource: `${env.PUBLIC_URL}/mcp`,
    authorization_servers: [env.PUBLIC_URL],
  },
  // Clients identify themselves with a web address they control, so strangers can't register here.
  clientIdMetadataDocumentEnabled: true,
  // Stay connected while in use, and drop access after 90 idle days.
  refreshTokenIdleTTL: 90 * 24 * 60 * 60,
})

export default {
  fetch: (request, env, ctx) => provider.fetch(request, env, ctx),
  /** Every minute, from the cron trigger in wrangler.jsonc. */
  async scheduled(_controller, env) {
    await sendDuePings(env, OWNER_ID, Date.now())
  },
} satisfies ExportedHandler<Env>
