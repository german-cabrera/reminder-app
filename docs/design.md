# Design

```
App ───────────REST /v1──┐
Test script ───REST /v1──┤
Claude ─────────MCP /mcp─┴→ sign-in → validation → Reminders → Store → D1
                                                       ↓
                                             rules (no I/O, given "now")
```

| Folder | Holds |
| --- | --- |
| `service/src/domain` | The rules: days, time zones, schedules, status and pings. No I/O, so they are easy to test. |
| `service/src/service` | `Reminders`, everything a person can do, and `Store`, all of the SQL. |
| `service/src/http` | The REST API, the answers from a ping's buttons, and the page that lets an assistant in. |
| `service/src/pings` | Sends due pings through ntfy, every minute. |
| `service/src/mcp` | The tools Claude can use. |

## Ideas

- **Item:** the rule. A title, the days it repeats (or one date), when pings start, when it is too late, and how it pings.
- **Occurrence:** one item on one day, with its own saved times. Editing an item changes today and later, never the past.
- **Event:** one answer: `done`, `skipped`, `snoozed` or `reopened`. Events are only ever added.

## Decisions

**A day ends at 3 am.** Something done at 12:30 am belongs to the day before. The time is a setting. Times earlier than it, such as a 1:00 deadline, fall at the end of the day.

**Missed is worked out, not stored.** It means unanswered with the deadline passed. A phone that was offline can send an answer late and the day is simply right, with nothing to undo. The cost is that nothing happens at the moment of missing. A "you missed this" alert would need a scheduled job.

**Occurrences are made a week ahead, whenever anything connects.** Phones need the times in advance to ping while offline. If nothing connects for a while, the gap is filled in the next time, before any edit applies.

**Events are ordered by when they were tapped,** not when they arrived. The device makes each event's ID, so retries never count twice.

**The service works out ping times.** Apps only schedule what they are given, so the rules exist once.

**Pings go out at most once.** Each run claims the minutes it covers before sending, so overlapping runs cannot both send. If nothing could be delivered, the claim is given back and the next run tries again, for up to 10 minutes. After that, the next repeat takes over.

**A ping carries its own key.** Each item gets its own ping. The buttons send the answer in the background, using a random link that only works for that item and expires after two days. The API token never leaves the service.

**Clock changes.** A time that does not exist moves later by the gap. A time that happens twice means the first.

## REST API

Send `Authorization: Bearer <API_TOKEN>`. Times are milliseconds since 1970 in UTC. Dates are local, `YYYY-MM-DD`.

| Request | Does |
| --- | --- |
| `GET /v1/me`, `PATCH /v1/me` | Time zone and daily times |
| `GET /v1/items?archived=true` | Items |
| `POST /v1/items` | Add an item. Send your own `id` to make retries safe. |
| `GET`, `PATCH`, `DELETE /v1/items/:id` | One item. Deleting stops it and keeps its history. |
| `GET /v1/days/today`, `GET /v1/days/:date` | A day with each status |
| `POST /v1/events` | Up to 100 answers. Each is accepted or turned down on its own. |
| `GET /v1/pings?hours=24` | Pings due if nothing else is answered |
| `GET /v1/history/:month` | A month as a grid, with totals |
| `GET /v1/sync?cursor=0` | Everything changed since a cursor |

`/p/:ping` is where a ping's buttons send their answer. It needs no token, only the ping's own link.

`status` is true at the moment it is sent. A device keeping a copy should work it out again from the times.

## Security

- The REST API takes one long random token. Claude signs in with OAuth and gets its own token, which only works for `/mcp`.
- Ping titles pass through ntfy, and anyone with the channel name can read them.
- Every query is limited to one user, although there is only one today. Sign-in for more people comes with the app.
- Assistants identify themselves with a web address they control. There is no open registration.

## Limits

- One owner until the app adds sign-in.
- All pings go to one ntfy channel. More people would each need their own.
- ntfy on iPhone cannot replace an old notification, so unanswered repeats pile up.
- D1 is one SQLite database. Very heavy use would mean splitting it or moving to Postgres.

## To reconsider later

**The every-minute check for due pings.** It is simple, and if one run fails the next catches up. The alternative is an exact alarm for the next ping, using a Durable Object. That only wakes the service when needed, but every add, edit, snooze and answer has to reset the alarm, and a missed reset could mean no ping. Look at this again when there are many users, when pings need to be exact to the second, or when an app schedules its own.

**Push to the iPhone app.** The first version of the app ships without it. The phone schedules pings from its own copy and syncs when it is opened. So something added or answered elsewhere, such as through Claude, may not reach the phone in time: a new item might not ping, and a finished one might still ping. With Apple's push service, the server would tell the phone about changes right away, and pings scheduled on the phone would stay as the offline backup. It needs a paid Apple developer account, a place to store each device's push token, and a sender in the service.
