# Reminder app

A daily checklist that keeps reminding you until you act, and keeps a history of what you did.

The name is temporary. The service works today. An iPhone app is next.

## What it does

- **Repeating items and one-off reminders.** Each has a time to start and a time when it is too late. A morning item done in the evening still counts.
- **Pings until you answer.** Urgent items ping every 5 minutes and normal ones every 30. Check-in items only ask once, in the evening.
- **Pings on your phone, with buttons.** Until there is an app, they arrive through [ntfy](https://ntfy.sh), a free notification app. Answer with Done, Snooze or Skip.
- **A real history.** Every day is done, skipped or missed, and past days can be corrected.
- **Works with Claude, or without it.** An app can do everything through the REST API. Claude can add reminders, answer them and report on your month.

## Run it

You need Node 22 or later.

```sh
cd service
npm install
cp .dev.vars.example .dev.vars   # then fill in both values
npm run migrate
npm run dev
```

Set your time zone first. It starts as UTC.

```sh
curl -X PATCH localhost:8787/v1/me \
  -H "Authorization: Bearer $API_TOKEN" \
  -d '{"timeZone": "Europe/Lisbon"}'
```

`npm run check` runs formatting, linting, types and every test.

### Test pings

`npm run dev` does not send pings by itself. To run the every-minute check once, start it with `npm run dev -- --test-scheduled` and open `localhost:8787/cdn-cgi/handler/scheduled`. Buttons on a phone only work once the service is online.

Without ntfy, on a Mac, `npm run reminders` puts pings in an Apple Reminders list called "Reminder App Test". Ticking one there marks it done. It is only for testing, and only works while the Mac is awake.

## Put it online

It runs on Cloudflare Workers with a D1 database. One person fits in the free plan.

1. `npx wrangler d1 create reminder-app` and `npx wrangler kv namespace create OAUTH_KV`
2. Put both IDs and your public address (`PUBLIC_URL`) in `wrangler.jsonc`
3. `npx wrangler secret put API_TOKEN` and `npx wrangler secret put OWNER_PASSWORD`, each at least 32 random characters
4. `npx wrangler d1 migrations apply reminder-app --remote`
5. `npx wrangler deploy`

### Get pings on your phone

1. Make up a long random channel name, such as the output of `openssl rand -hex 16`. Anyone who knows it can read your pings.
2. Install ntfy, tap **+** and subscribe to that name.
3. Create a free ntfy account and an access token there, so the sending limit is yours alone.
4. `npx wrangler secret put NTFY_TOPIC` and `npx wrangler secret put NTFY_TOKEN`

ntfy's free plan allows 250 messages a day. Each item sends its own, so many ignored items could reach that.

To connect Claude, add `<your address>/mcp` as a custom connector and enter the owner password when asked.

## How it is built

[docs/design.md](docs/design.md) covers the design, the API and why things are the way they are.

## License

[AGPL-3.0](LICENSE). If you run a changed version as a service, share your changes.
