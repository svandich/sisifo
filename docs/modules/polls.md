# polls

**Path:** `src/polls/`

## Purpose

Recurring **native Telegram and Discord polls** for a category: "every Tuesday at 12:00, ask the chats subscribed to `entrenamiento_semanal` *¿Participas mañana?* with *Sí / No*." It exists so organizers know who's coming to a training the day before it happens. It also records who voted what, and can resolve voters to ProgComp users so organizers get the AtCoder handles of everyone who answered *Sí*.

Deliberately **not** tied to [`schedules`](schedules.md) or [`announcements`](announcements.md). A poll has its own weekday-based cadence instead of being derived from a schedule's `nextRunAt`. Schedules run on an every-N-days interval, can be paused when their pool runs out, and fire at the *announcement* time, not the contest time. Deriving "the day before" from that would be fragile. The admin just picks the weekday(s) the poll goes out. If the training moves, edit the poll too.

## Files

- `polls.service.ts`: `PollsService`. CRUD, validation, the `@Cron(EVERY_MINUTE)` dispatcher, and fan-out to Telegram and Discord.
- `poll-history.service.ts`: `PollHistoryService`. Records each send (round + per-chat message), stores incoming votes, and builds the voter list (see "Vote history").
- `entities/recurring-poll.entity.ts`: `RecurringPoll` TypeORM entity.
- `entities/poll-round.entity.ts`, `entities/poll-message.entity.ts`, `entities/poll-vote.entity.ts`: vote history.
- `polls.module.ts`: registers the entities and imports [`categories`](categories.md), [`subscriptions`](subscriptions.md), [`telegram`](telegram.md), [`settings`](settings.md) and [`progcomp`](progcomp.md).

Managed only through [`admin`](admin.md)'s `PollsController`. There's no bot command for it.

## Data model

`RecurringPoll` (table `recurring_polls`):

| Column | Notes |
|---|---|
| `id` | int, PK |
| `categoryId` | FK-by-convention to `Category.id`. **Who receives the poll is resolved at send time** from the category's subscriptions (see "Targets"), not stored on the poll, so moving the subscription moves the poll with it. Any category type is allowed |
| `question` | 1–300 chars (Telegram's and Discord's limit) |
| `options` | `simple-json` `string[]`, 2–10 entries, each 1–55 chars (Discord's answer limit; Telegram allows 100, but a category can have both), trimmed, blanks dropped |
| `weekdays` | `simple-json` `number[]`, `0` = domingo … `6` = sábado, deduped and sorted. Read as the weekday **in the configured time zone**, not UTC |
| `hour`, `minute` | wall clock in the configured zone ([settings](settings.md)) |
| `isAnonymous` | default `false`. The point is seeing *who* answered, so non-anonymous is the default (Telegram's own default is anonymous). An anonymous poll **skips Discord**: Discord polls always show who voted |
| `allowsMultipleAnswers` | default `false` |
| `active` | pause/resume. Set to `false` automatically if the category is deleted |
| `nextRunAt` | next scheduled send |
| `lastSentAt` | nullable. Last time the dispatcher actually sent it. The panel's "Enviar ahora" does **not** update it |

History tables (FK-by-convention, all cleaned up by `delete()`):

| Entity (table) | Columns | Notes |
|---|---|---|
| `PollRound` (`poll_rounds`) | `pollId`, `question`, `options`, `manual`, `sentAt` | One firing across all chats. Question/options are **snapshotted** so old votes stay readable after the poll is edited (option indexes would otherwise point at the new labels). `manual` = sent from "Enviar ahora" |
| `PollMessage` (`poll_messages`) | `roundId`, `platform` (`telegram`/`discord`), `chatId` (Discord: channel id), `threadId`, `messageId`, `platformPollId` | One per chat/channel the round reached. Unique `(platform, platformPollId)`: votes carry only the poll's id (Telegram's poll id; for Discord the poll *is* its message, so `platformPollId` = message id), so this is how a vote finds its round and chat |
| `PollVote` (`poll_votes`) | `messageId`, `voterId`, `username`, `displayName`, `optionIds`, `votedAt` | A person's **current** answer on one message. Unique `(messageId, voterId)`. Re-voting overwrites; retracting deletes the row |

## Timing model

`nextOccurrence(weekdays, hour, minute, from, tz)` is the first slot strictly after `from` whose local calendar day is one of `weekdays`, at `hour:minute` local. It's built on [`common`](common.md)'s `zonedTimeToUtc`, so it's DST-correct (12:00 stays 12:00 across Chile's April/September change).

- `create()` uses the next slot from now.
- After each fire, the next slot is computed from *now*, not from the old `nextRunAt`. Downtime therefore never causes a catch-up burst.
- **Any** change to `weekdays` or `hour`/`minute` recomputes from now. Unlike recurring schedules, the weekday set fully defines the cadence, so there's no "place in the cycle" to preserve.
- Resuming a paused poll whose `nextRunAt` already passed recomputes it too.
- `retimeAllForTimezone()` recomputes every poll after the zone changes. It's called by [`admin`](admin.md)'s `SettingsController`, for the same cycle-avoidance reason as `SchedulesService.retimeAllForTimezone()`.

## Dispatch (`dispatch()`, `@Cron(EVERY_MINUTE)`)

1. Loads `active` polls with `nextRunAt <= now`.
2. Advances `nextRunAt` **before** sending. A partial failure must not leave the poll due, or it would re-send every minute to the chats where it did go through. Failed chats are logged and not retried.
3. **Late runs are skipped, not sent.** If the slot is more than 3 hours behind (`MAX_LATENESS_MS`, e.g. the bot was down), it's logged and dropped. A "¿participas mañana?" arriving on the day of the contest is worse than none.
4. Otherwise sends to every target and sets `lastSentAt`.

Unlike [`announcements`](announcements.md), this dispatcher does **not** wait for the Discord client to be ready. A Discord copy sent before login finishes just fails (logged) and the rest go out. Polls fire at a fixed minute, so holding the whole round back would delay the Telegram copies too.

## Targets

Every **non-`adminOnly`** [subscription](subscriptions.md) of the category. Telegram ones are deduped by `(chatId, threadId)`, and topic subscriptions get the poll inside that topic (`message_thread_id`). Discord ones are deduped by channel and get a native Discord poll (`DiscordClientService.sendPoll`).

- Admin-only subscriptions are skipped. Those chats exist so organizers can see hidden simulación details, not to be asked whether they're attending.
- A chat subscribed both ways gets the poll once, through its public subscription.
- **Discord polls last 24 hours** (`DISCORD_POLL_HOURS` in [`discord-client`](discord-client.md)). Discord requires a duration and closes the poll afterwards. Telegram polls stay open.
- Anonymous polls skip Discord (see `isAnonymous`).

## Vote history

- **Recording sends.** `send()` creates the `PollRound` only once there's at least one target. Each successful copy is saved as a `PollMessage` **right after its send**, before the next chat, so a vote cast seconds later finds it. A round that reached no chat is deleted.
- **Recording votes.** `PollHistoryService` registers with `TelegramService.onPollAnswer` and `DiscordClientService.onPollVote` at init.
  - **Different shapes:** Telegram sends the voter's whole selection (empty = retracted), so it's stored as is. Discord sends one add/remove event **per answer** (1-based `answer_id`), so the stored selection is patched, and the row is deleted once it's empty.
  - **Discord names:** fetched once per new voter (`fetchUserNames`, username + global name).
  - **One at a time:** votes are applied through a promise queue. A quick vote change fires two updates (on Discord, a remove then an add), and run concurrently both could miss the existing row and hit the unique index.
  - **Unknown polls:** votes on polls with no `PollMessage` (sent before this existed, or not by the dispatcher) are ignored.
- **Anonymous polls record nothing.** Telegram doesn't send `poll_answer` for them, and they aren't sent to Discord at all. That's one more reason `isAnonymous` defaults to `false`.
- **Reading (`roundVoters`).**
  - **Merged per person:** someone who voted in two chats of the same round appears once, with the union of their answers and the latest name.
  - **ProgComp lookup:** if [`progcomp`](progcomp.md) is configured, voters are resolved to ProgComp users **live on every read**, never stored, so a user who adds their handle later shows up on refresh. A failed lookup still returns the voters, with `lookup: 'error'`.
  - **`byOption`:** the matched voters' AtCoder handles for each option, which is the list organizers copy out.
- **Merging is per platform.** Voters are keyed by `(platform, voterId)`. A person who votes on both Telegram and Discord appears twice, because nothing on this side knows the two accounts are the same person.
- **What a voter is matched by.** The Telegram user id or the Discord user id first, then the username. Lookups are batched per platform. Matching happens on the ProgComp side (see [`progcomp`](progcomp.md)).

## Public API

- `create(dto)` / `update(id, partialDto)` / `delete(id)` / `findAll()`.
- `sendNow(id)`: sends immediately to the current targets without touching `nextRunAt`/`lastSentAt`. Meant for testing from the panel. Throws a user-facing error if there are no targets or nothing went through (e.g. `TELEGRAM_TOKEN` unset, bot removed from the chat).
- `retimeAllForTimezone()`: see above.
- `PollHistoryService.listRounds(pollId)`: last 50 rounds, newest first, with chat/voter counts.
- `PollHistoryService.roundVoters(roundId)`: see "Vote history".
- `static nextOccurrence(...)`: pure. Exposed for reuse and testing.

## Dependencies

`CategoriesModule`, `SubscriptionsModule` (targets), `TelegramModule` (`TelegramService.sendPoll`/`onPollAnswer`, `TelegramRegistryService` for chat titles), `DiscordClientModule` (`sendPoll`/`onPollVote`/`fetchUserNames`/`channelLabel`), `SettingsModule` (zone), `ProgCompModule` (voter lookup). Imported by [`admin`](admin.md).
