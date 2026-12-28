import { AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider'
import type { ConsentDescription, OAuthHelpers } from '@cloudflare/workers-oauth-provider'
import { Hono } from 'hono'
import { html } from 'hono/html'
import { OWNER_ID } from './api'
import { matchesSecret } from './secrets'

/** The page where the owner lets Claude, or another assistant, in. */
export const authorize = new Hono<{ Bindings: Env & { OAUTH_PROVIDER: OAuthHelpers } }>()

const page = (title: string, body: unknown) =>
  html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title}</title>
      </head>
      <body>
        <h1>${title}</h1>
        ${body}
      </body>
    </html>`

const consentForm = (details: ConsentDescription, handle: string) =>
  page(
    `Let ${details.clientName} use your reminders?`,
    html`<p>
        ${
          details.clientDomain
            ? html`Published by <strong>${details.clientDomain}</strong>.`
            : 'This app registered itself, so its name is not verified.'
        }
        Access will be sent to <strong>${details.redirectHost}</strong>.
      </p>
      ${
        details.redirectIsLoopback
          ? html`<p>
              <strong>This sends access to an app on your computer.</strong> Continue only if you
              just started connecting it.
            </p>`
          : ''
      }
      <p>It will be able to see, add, change and answer your reminders.</p>
      <form method="post">
        <input type="hidden" name="handle" value="${handle}" />
        <p>
          <label>
            Password
            <input type="password" name="password" autocomplete="current-password" />
          </label>
        </p>
        <button name="decision" value="approve">Allow</button>
        <button name="decision" value="deny">Deny</button>
      </form>`,
  )

authorize.get('/', async (c) => {
  const oauth = c.env.OAUTH_PROVIDER
  const request = await oauth.parseAuthRequest(c.req.raw)
  const details = await oauth.describeConsent(request)
  const consent = await oauth.beginConsent(request)
  consent.headers.set('Content-Type', 'text/html; charset=utf-8')
  return new Response(String(await consentForm(details, consent.handle)), {
    headers: consent.headers,
  })
})

authorize.post('/', async (c) => {
  const oauth = c.env.OAUTH_PROVIDER
  const form = await c.req.raw.clone().formData()
  const handle = String(form.get('handle'))
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(c.req.raw, handle)
    return new Response(null, { status: 302, headers: denied.headers })
  }
  if (!(await matchesSecret(String(form.get('password') ?? ''), c.env.OWNER_PASSWORD))) {
    return c.html(page('Wrong password', html`<p>Go back and try again.</p>`), 401)
  }
  const approved = await oauth.approveConsent(c.req.raw, handle)
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: OWNER_ID,
    metadata: {},
    scope: approved.request.scope,
    props: { userId: OWNER_ID },
  })
  approved.headers.set('Location', redirectTo)
  return new Response(null, { status: 302, headers: approved.headers })
})

authorize.onError((error, c) => {
  if (error instanceof AuthorizationError && error.redirectTo) return c.redirect(error.redirectTo)
  if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
    const reason =
      error instanceof AuthorizationError ? error.description : 'This app could not be verified.'
    return c.html(page('Could not connect', html`<p>${reason}</p>`), 400)
  }
  console.error(error)
  return c.html(page('Something went wrong', html`<p>Try connecting again.</p>`), 500)
})
