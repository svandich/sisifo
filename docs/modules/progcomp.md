# progcomp

**Path:** `src/progcomp/`

## Purpose

Client for the ProgCompJOliva platform's bot API (a separate repo/service). It does two things:

- **Lookups:** map Discord/Telegram accounts to platform users and their judge handles, so [`polls`](polls.md) can show each voter's ProgComp user and AtCoder handle.
- **`/vincular`:** the Discord command that links the invoker's Discord account to their ProgComp user, with proof of ownership.

Optional, like Telegram. Without `PROGCOMP_API_URL` **and** `PROGCOMP_BOT_TOKEN`, `isEnabled()` is false and callers carry on without the data.

## Files

- `progcomp.service.ts`: `ProgCompService`.
- `vincular.command.ts`: `VincularCommand`, the `/vincular` slash command. Registered by [`bot`](bot.md).
- `progcomp.module.ts`: provides/exports both. No entities, no imports (config is global).

## Public API

- `isEnabled(): boolean`
- `lookupUsers(platform: 'discord' | 'telegram', accounts: { id, username? }[]): Promise<{ matchedBy, user }[]>`. Results come back **in request order**, one per account. `user` is `{ nickname, atcoderHandle, codeforcesHandle }` or null. It calls `POST {PROGCOMP_API_URL}/api/bot/users/lookup` with the `X-Bot-Token` header, in chunks of 500 (the API's cap). Unlike the Telegram/Discord senders, it **throws** a user-facing error when the request fails (a 401 says the token was rejected), because the caller decides how to degrade.

- `createDiscordLinkToken(discordId, username): Promise<{ token, linkUrl, expiresInMinutes, linkedNickname }>`. Calls `POST /api/bot/discord/link-tokens`. Throws a user-facing error like `lookupUsers`.

## `/vincular`

- **How it links.** Discord tells the bot who ran the command (`interaction.user`), so the id is proven. Sisifo asks ProgComp for a one-time link (15 min), and the user opens it while signed in to ProgComp. That's the only way a ProgComp user's `DiscordId` gets set: no typing ids in, no Developer Mode.
- **Ephemeral on purpose.** Whoever redeems the link gets this Discord account linked to *their* ProgComp user, so the reply is only visible to the invoker, and it tells them not to share it.
- **The link.** `linkUrl` is null when the API has no `Frontend:BaseUrl`; the reply then shows the bare token to enter on the profile instead. If the account is already linked, the reply names the user (`linkedNickname`). Redeeming with another user moves the link there.
- **Not configured.** Without `PROGCOMP_*`, the command answers that linking isn't configured.
- **Discord only.** On Telegram, users link from the ProgComp profile instead (the site's own bot, `/start <token>`).

## How the API matches (behavior lives on the ProgComp side)

- **By id first.** Discord: the user's self-declared `DiscordId`. Telegram: the chat id saved when the user linked the *site's own* Telegram bot from their profile. A private chat's id equals the Telegram user id, and user ids are the same across bots, so it matches the ids sisifo sees.
- **Then by username.** If the id matches nobody, the username is compared case-insensitively against the handles users typed in their profile.
- **Ambiguous handles.** Those handles aren't unique or verified, so a username two users claim returns `matchedBy: 'ambiguous'` and no user, rather than a guess.
- **Only active users match.**

## Setup

A ProgComp admin creates the token with `POST /api/admin/bot-clients` `{ "name": "sisifo" }` on that API. The token is shown once. It goes into `PROGCOMP_BOT_TOKEN`.

## Dependencies

None (uses the global `ConfigService` and `axios`). Imported by [`polls`](polls.md) (lookups) and [`bot`](bot.md) (registers `VincularCommand`).
