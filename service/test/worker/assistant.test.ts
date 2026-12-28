import { SELF } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ORIGIN = 'http://localhost:8787'
const CLIENT_ID = 'https://assistant.example/client.json'
const REDIRECT = 'https://assistant.example/callback'
const PASSWORD = 'test-password-that-is-long-enough-000'

const base64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

beforeEach(() => {
  // Stands in for the assistant's public description of itself.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url !== CLIENT_ID) return new Response(null, { status: 404 })
    return Response.json({
      client_id: CLIENT_ID,
      client_name: 'Test <Assistant>',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
    })
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

async function openConsent(redirect = REDIRECT) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)).buffer)
  const challenge = base64url(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  )
  const url = `${ORIGIN}/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: 'reminders offline_access',
    state: 'abc',
    resource: `${ORIGIN}/mcp`,
  })}`
  const page = await SELF.fetch(url, { redirect: 'manual' })
  const text = await page.text()
  const handle = /name="handle" value="([^"]+)"/.exec(text)?.[1] ?? ''
  const cookie = (page.headers.get('Set-Cookie') ?? '').split(';')[0] ?? ''
  const submit = (fields: Record<string, string>, withCookie = cookie) =>
    SELF.fetch(url, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: withCookie, Origin: ORIGIN },
      body: new URLSearchParams({ handle, ...fields }),
    })
  return { page, text, submit, verifier }
}

async function connect() {
  const { submit, verifier } = await openConsent()
  const allowed = await submit({ decision: 'approve', password: PASSWORD })
  const code = new URL(allowed.headers.get('Location') ?? '').searchParams.get('code') ?? ''
  const response = await SELF.fetch(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
      resource: `${ORIGIN}/mcp`,
    }),
  })
  expect(response.status).toBe(200)
  return (await response.json<{ access_token: string }>()).access_token
}

const rpc = (token: string, method: string, params: unknown = {}) =>
  SELF.fetch(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })

describe('connecting an assistant', () => {
  it('turns away anyone without a token', async () => {
    const response = await rpc('nope', 'tools/list')
    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toContain('resource_metadata')
    // The app's token is only for the app.
    expect((await rpc('test-api-token-that-is-long-enough-000', 'tools/list')).status).toBe(401)
  })

  it('shows who is asking, escaped and never in a frame', async () => {
    const { page, text } = await openConsent()
    expect(page.status).toBe(200)
    expect(text).toContain('Test &lt;Assistant&gt;')
    expect(text).toContain('assistant.example')
    expect(page.headers.get('Content-Security-Policy')).toContain('frame-ancestors')
  })

  it('needs the password', async () => {
    const { submit } = await openConsent()
    expect((await submit({ decision: 'approve', password: 'guess' })).status).toBe(401)
    expect((await submit({ decision: 'approve' })).status).toBe(401)
    // The page still works after a wrong guess.
    expect((await submit({ decision: 'approve', password: PASSWORD })).status).toBe(302)
  })

  it('cannot be approved from another browser', async () => {
    const { submit } = await openConsent()
    expect((await submit({ decision: 'approve', password: PASSWORD }, '')).status).toBe(400)
  })

  it('never sends anyone to an address the assistant did not list', async () => {
    const { page } = await openConsent('https://evil.example/callback')
    expect(page.status).toBe(400)
    expect(page.headers.get('Location')).toBeNull()
  })

  it('can be denied', async () => {
    const { submit } = await openConsent()
    const denied = await submit({ decision: 'deny' })
    expect(denied.headers.get('Location')).toContain('error=access_denied')
  })
})

describe('the assistant tools', () => {
  it('adds, answers and reports', async () => {
    const token = await connect()
    const use = async (name: string, args: unknown = {}) => {
      const response = await rpc(token, 'tools/call', { name, arguments: args })
      const { result } = await response.json<{
        result: { isError?: boolean; content: { text: string }[] }
      }>()
      return { failed: result.isError ?? false, text: result.content[0]?.text ?? '' }
    }

    const listed = await (
      await rpc(token, 'tools/list')
    ).json<{
      result: { tools: { name: string }[] }
    }>()
    expect(listed.result.tools.map(({ name }) => name)).toEqual([
      'get_day',
      'list_items',
      'add_item',
      'update_item',
      'stop_item',
      'answer_reminder',
      'get_history',
      'get_settings',
      'update_settings',
    ])

    const { id } = JSON.parse(
      (await use('add_item', { title: 'Stretch', repeat: { days: [1, 2, 3, 4, 5, 6, 7] } })).text,
    ) as { id: string }
    const day = JSON.parse((await use('get_day')).text) as {
      date: string
      reminders: { occurrenceId: string }[]
    }
    const occurrenceId = `${id}:${day.date}`
    expect(day.reminders.map((one) => one.occurrenceId)).toContain(occurrenceId)

    expect((await use('answer_reminder', { occurrenceId, answer: 'done' })).text).toContain(
      '"status":"done"',
    )
    expect((await use('get_history', { month: day.date.slice(0, 7) })).text).toContain('"done":1')

    expect(await use('answer_reminder', { occurrenceId, answer: 'snoozed' })).toMatchObject({
      failed: true,
      text: 'Say how many minutes to snooze for',
    })
    expect((await use('stop_item', { id: 'nothing' })).failed).toBe(true)
    expect((await use('add_item', { title: 'x', repeat: { days: [9] } })).failed).toBe(true)
  })
})
