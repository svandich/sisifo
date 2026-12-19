import { Injectable, Logger } from '@nestjs/common';
import { Client, GuildChannel } from 'discord.js';

/** One vote added to / removed from an answer of a native Discord poll (`answerId` is 1-based). */
export interface DiscordPollVote {
  channelId: string;
  messageId: string;
  userId: string;
  answerId: number;
  added: boolean;
}

/**
 * Discord requires every poll to have a duration (1–768 h). A day covers a "¿participas mañana?"
 * poll; Discord closes it afterwards and no more votes arrive.
 */
const DISCORD_POLL_HOURS = 24;

@Injectable()
export class DiscordClientService {
  private readonly logger = new Logger(DiscordClientService.name);
  private client?: Client;
  // Registered by `polls`; kept here because this module is the one every module can import.
  private pollVoteHandler: ((vote: DiscordPollVote) => Promise<void>) | null = null;

  set(client: Client) {
    this.client = client;
    // Raw gateway events instead of discord.js's messagePollVoteAdd/Remove: those are dropped when
    // the poll's message isn't cached (e.g. any vote after a bot restart).
    client.on('raw', (packet: { t?: string; d?: Record<string, unknown> }) => {
      if (packet.t !== 'MESSAGE_POLL_VOTE_ADD' && packet.t !== 'MESSAGE_POLL_VOTE_REMOVE') return;
      const d = packet.d ?? {};
      if (!this.pollVoteHandler) return;
      this.pollVoteHandler({
        channelId: String(d.channel_id),
        messageId: String(d.message_id),
        userId: String(d.user_id),
        answerId: Number(d.answer_id),
        added: packet.t === 'MESSAGE_POLL_VOTE_ADD',
      }).catch((err) => this.logger.error(`Error registrando voto de Discord: ${err.message}`));
    });
  }

  get(): Client | undefined {
    return this.client;
  }

  /** Sets who receives votes on native Discord polls. One handler; a later call replaces it. */
  onPollVote(handler: (vote: DiscordPollVote) => Promise<void>) {
    this.pollVoteHandler = handler;
  }

  /**
   * Sends a native Discord poll to a text channel. Returns the message id (Discord identifies a poll
   * by its message), or null if it didn't go through. Errors are logged, never thrown.
   */
  async sendPoll(channelId: string, question: string, options: string[], allowMultiselect: boolean): Promise<{ messageId: string } | null> {
    const client = this.client;
    if (!client?.isReady()) {
      this.logger.error(`Encuesta de Discord a ${channelId} no enviada: el cliente de Discord no está listo.`);
      return null;
    }
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isSendable()) throw new Error('el canal no existe o no admite mensajes');
      const msg = await channel.send({
        poll: {
          question: { text: question },
          answers: options.map((text) => ({ text })),
          duration: DISCORD_POLL_HOURS,
          allowMultiselect,
        },
      });
      return { messageId: msg.id };
    } catch (err) {
      this.logger.error(`Error enviando encuesta de Discord a ${channelId}: ${err.message}`);
      return null;
    }
  }

  /** The user's username and display name (global name), or null if Discord doesn't know them. */
  async fetchUserNames(userId: string): Promise<{ username: string; displayName: string } | null> {
    const user = await this.client?.users.fetch(userId).catch(() => null);
    return user ? { username: user.username, displayName: user.globalName ?? user.username } : null;
  }

  /** "Server #channel" from the cache, for display; null if the channel isn't known. */
  channelLabel(channelId: string): string | null {
    const channel = this.client?.channels.cache.get(channelId);
    return channel instanceof GuildChannel ? `${channel.guild.name} #${channel.name}` : null;
  }
}
