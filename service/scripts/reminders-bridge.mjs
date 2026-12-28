/**
 * Shows pings in Apple Reminders until there is an app. For testing on a Mac.
 *
 *   npm run reminders            keep running, checking every 20 seconds
 *   npm run reminders -- --once  check once and stop
 *
 * It only touches its own list. iCloud then syncs that list to an iPhone.
 * Set SERVICE_URL and API_TOKEN, or put API_TOKEN in .dev.vars.
 */
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { planBridge } from './bridge-plan.mjs'

const LIST = process.env.REMINDERS_LIST ?? 'Reminder App Test'
const SERVICE = process.env.SERVICE_URL ?? 'http://localhost:8787'
const EVERY = 20_000
/** Only the next few hours, so the list stays short. */
const HOURS = 6

const run = promisify(execFile)

function apiToken() {
  if (process.env.API_TOKEN) return process.env.API_TOKEN
  try {
    const file = readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
    const token = /^API_TOKEN=(.+)$/m.exec(file)?.[1]?.trim()
    if (token) return token
  } catch {
    // Falls through to the message below.
  }
  throw new Error('Set API_TOKEN, or put it in .dev.vars')
}

async function call(token, path, body) {
  const response = await fetch(`${SERVICE}/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`${path} answered ${response.status}`)
  return response.json()
}

/** Runs inside osascript. The key lives in the notes, which is how a reminder is recognized. */
const JXA = `function run([input]) {
  const { list: name, changes } = JSON.parse(input)
  const app = Application('Reminders')
  const lists = app.lists.whose({ name })
  if (lists.length === 0) app.defaultAccount.lists.push(app.List({ name }))
  const list = app.lists.whose({ name })[0]
  const find = (key) => list.reminders.whose({ body: key })[0]
  for (const change of changes) {
    if (change.action === 'add') {
      const at = new Date(change.alertAt)
      list.reminders.push(app.Reminder({ name: change.title, body: change.key, dueDate: at, remindMeDate: at }))
      continue
    }
    const reminder = find(change.key)
    if (change.action === 'complete') reminder.completed = true
    if (change.action === 'alert') {
      const at = new Date(change.alertAt)
      if (change.reopen) reminder.completed = false
      reminder.name = change.title
      reminder.dueDate = at
      reminder.remindMeDate = at
    }
  }
  const time = (date) => (date ? date.getTime() : null)
  const all = list.reminders
  const [keys, done, completed, alerts] =
    [all.body(), all.completed(), all.completionDate(), all.remindMeDate()]
  return JSON.stringify(keys.map((key, i) => ({
    key: key ?? '',
    completedAt: done[i] ? time(completed[i]) : null,
    alertAt: time(alerts[i]),
  })))
}`

async function reminders(changes = []) {
  const input = JSON.stringify({ list: LIST, changes })
  const { stdout } = await run('osascript', ['-l', 'JavaScript', '-e', JXA, input], {
    timeout: 60_000,
  })
  return JSON.parse(stdout)
}

async function check(token) {
  const existing = await reminders()
  const { events, changes } = planBridge(await call(token, `/pings?hours=${HOURS}`), existing)
  if (events.length > 0) {
    const { results } = await call(token, '/events', { events: events.slice(0, 100) })
    for (const result of results) {
      console.log(result.accepted ? 'Marked done' : `Not accepted: ${result.reason}`)
    }
  }
  if (changes.length > 0) {
    await reminders(changes)
    console.log(`Updated ${changes.length} in "${LIST}"`)
  }
}

const token = apiToken()
if (process.argv.includes('--once')) {
  await check(token)
} else {
  console.log(`Sending pings to "${LIST}". Press Control-C to stop.`)
  for (;;) {
    try {
      await check(token)
    } catch (error) {
      console.error(`Will try again: ${error.message}`)
    }
    await new Promise((resolve) => setTimeout(resolve, EVERY))
  }
}
