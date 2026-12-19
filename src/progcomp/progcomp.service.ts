import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';

export type ChatPlatform = 'discord' | 'telegram';

export interface PlatformAccount {
  id: string;
  username?: string | null;
}

export interface ProgCompUser {
  nickname: string;
  atcoderHandle: string | null;
  codeforcesHandle: string | null;
}

export interface ProgCompMatch {
  /** `id`, `username`, `ambiguous` (a username two platform users claim: no user returned), or null. */
  matchedBy: 'id' | 'username' | 'ambiguous' | null;
  user: ProgCompUser | null;
}

/** The API caps one lookup at this many accounts. */
const MAX_PER_REQUEST = 500;

/**
 * Client for the ProgCompJOliva platform's bot API: maps Discord/Telegram accounts to platform users
 * (nickname + judge handles), and creates the one-time links behind `/vincular`. Optional: without
 * `PROGCOMP_API_URL` + `PROGCOMP_BOT_TOKEN` it reports itself disabled and callers carry on without it.
 */
@Injectable()
export class ProgCompService {
  private readonly logger = new Logger(ProgCompService.name);

  constructor(private readonly config: ConfigService) {}

  isEnabled(): boolean {
    return Boolean(this.config.get<string>('PROGCOMP_API_URL') && this.config.get<string>('PROGCOMP_BOT_TOKEN'));
  }

  /**
   * Asks ProgComp for a one-time link that ties this Discord account to whichever signed-in user opens
   * it. `linkUrl` is null when the API has no `Frontend:BaseUrl` (show the bare token then);
   * `linkedNickname` is the ProgComp user it's already linked to, if any. Throws a user-facing error.
   */
  async createDiscordLinkToken(
    discordId: string,
    username: string,
  ): Promise<{ token: string; linkUrl: string | null; expiresInMinutes: number; linkedNickname: string | null }> {
    try {
      const res = await axios.post(
        `${this.baseUrl()}/api/bot/discord/link-tokens`,
        { discordId, username },
        { headers: { 'X-Bot-Token': this.config.get<string>('PROGCOMP_BOT_TOKEN') ?? '' }, timeout: 15_000 },
      );
      return res.data;
    } catch (err) {
      throw this.toUserError(err);
    }
  }

  private baseUrl(): string {
    return (this.config.get<string>('PROGCOMP_API_URL') ?? '').replace(/\/+$/, '');
  }

  private toUserError(err: Error): Error {
    const status = axios.isAxiosError(err) ? err.response?.status : undefined;
    this.logger.error(`Error llamando a ProgComp: ${status ?? ''} ${err.message}`);
    if (status === 401) return new Error('ProgComp rechazó el token del bot (PROGCOMP_BOT_TOKEN).');
    return new Error(`No se pudo contactar a ProgComp: ${err.message}`);
  }

  /**
   * Resolves each account, returned in the same order. Throws a user-facing error if the API is
   * unreachable or rejects the token. Call `isEnabled()` first.
   */
  async lookupUsers(platform: ChatPlatform, accounts: PlatformAccount[]): Promise<ProgCompMatch[]> {
    const baseUrl = this.baseUrl();
    const token = this.config.get<string>('PROGCOMP_BOT_TOKEN') ?? '';
    const results: ProgCompMatch[] = [];

    for (let i = 0; i < accounts.length; i += MAX_PER_REQUEST) {
      const chunk = accounts.slice(i, i + MAX_PER_REQUEST);
      try {
        const res = await axios.post(
          `${baseUrl}/api/bot/users/lookup`,
          { platform, accounts: chunk.map((a) => ({ id: a.id, username: a.username ?? null })) },
          { headers: { 'X-Bot-Token': token }, timeout: 15_000 },
        );
        for (const r of res.data.results as ProgCompMatch[]) results.push({ matchedBy: r.matchedBy, user: r.user });
      } catch (err) {
        throw this.toUserError(err);
      }
    }
    return results;
  }
}
