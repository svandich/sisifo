import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { PollRound } from './entities/poll-round.entity';
import { PollMessage } from './entities/poll-message.entity';
import { PollVote } from './entities/poll-vote.entity';
import { RecurringPoll } from './entities/recurring-poll.entity';
import { TelegramPollAnswer, TelegramService } from '../telegram/telegram.service';
import { TelegramRegistryService } from '../telegram/telegram-registry.service';
import { ChatPlatform, ProgCompMatch, ProgCompService } from '../progcomp/progcomp.service';
import { DiscordClientService, DiscordPollVote } from '../discord-client/discord-client.service';

const ROUNDS_LISTED = 50;

export interface RoundVoter {
  platform: ChatPlatform;
  voterId: string;
  username: string | null;
  displayName: string;
  optionIds: number[];
  options: string[];
  chats: string[];
  votedAt: Date;
  matchedBy: ProgCompMatch['matchedBy'];
  user: ProgCompMatch['user'];
}

/**
 * Who answered what on each sent poll: records every round/message the dispatcher sends, stores
 * incoming Telegram and Discord votes, and resolves voters to ProgComp users (AtCoder handles) on read.
 */
@Injectable()
export class PollHistoryService implements OnModuleInit {
  // Votes are applied one at a time: a quick vote change fires two updates (Discord: remove + add),
  // and run concurrently both could miss the existing row and collide on the (message, voter) index.
  private answerQueue: Promise<void> = Promise.resolve();

  constructor(
    @InjectRepository(PollRound) private readonly rounds: Repository<PollRound>,
    @InjectRepository(PollMessage) private readonly messages: Repository<PollMessage>,
    @InjectRepository(PollVote) private readonly votes: Repository<PollVote>,
    private readonly telegram: TelegramService,
    private readonly registry: TelegramRegistryService,
    private readonly progcomp: ProgCompService,
    private readonly discord: DiscordClientService,
  ) {}

  onModuleInit() {
    this.telegram.onPollAnswer((answer) => this.enqueue(() => this.recordTelegramAnswer(answer)));
    this.discord.onPollVote((vote) => this.enqueue(() => this.recordDiscordVote(vote)));
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.answerQueue.then(task);
    this.answerQueue = run.catch(() => undefined);
    return run;
  }

  createRound(poll: RecurringPoll, manual: boolean): Promise<PollRound> {
    return this.rounds.save(
      this.rounds.create({ pollId: poll.id, question: poll.question, options: [...poll.options], manual, sentAt: new Date() }),
    );
  }

  /** Saved right after each send, so a vote cast seconds later already finds its message. */
  recordMessage(
    round: PollRound,
    target: { platform: ChatPlatform; chatId: string; threadId?: string },
    sent: { messageId: string; pollId: string },
  ) {
    return this.messages.save(
      this.messages.create({
        roundId: round.id,
        platform: target.platform,
        chatId: target.chatId,
        threadId: target.threadId ?? null,
        messageId: sent.messageId,
        platformPollId: sent.pollId,
      }),
    );
  }

  /** A round that reached no chat is noise in the history. */
  async discardRound(round: PollRound) {
    await this.rounds.delete(round.id);
  }

  async deleteForPoll(pollId: number) {
    const roundIds = (await this.rounds.find({ where: { pollId }, select: { id: true } })).map((r) => r.id);
    if (!roundIds.length) return;
    const messageIds = (await this.messages.find({ where: { roundId: In(roundIds) }, select: { id: true } })).map((m) => m.id);
    if (messageIds.length) await this.votes.delete({ messageId: In(messageIds) });
    await this.messages.delete({ roundId: In(roundIds) });
    await this.rounds.delete({ id: In(roundIds) });
  }

  private async recordTelegramAnswer(answer: TelegramPollAnswer) {
    // Polls the bot didn't send through a recurring poll (or sent before history existed) are ignored.
    const message = await this.messages.findOneBy({ platform: 'telegram', platformPollId: answer.pollId });
    if (!message) return;

    const existing = await this.votes.findOneBy({ messageId: message.id, voterId: answer.userId });
    if (answer.optionIds.length === 0) {
      if (existing) await this.votes.delete(existing.id);
      return;
    }
    await this.votes.save({
      ...(existing ?? {}),
      messageId: message.id,
      voterId: answer.userId,
      username: answer.username,
      displayName: answer.displayName,
      optionIds: answer.optionIds,
    });
  }

  /**
   * Discord reports one event per answer added/removed (answer ids are 1-based), not the whole
   * selection like Telegram, so the stored selection is patched. Names are fetched once per new voter.
   */
  private async recordDiscordVote(vote: DiscordPollVote) {
    const message = await this.messages.findOneBy({ platform: 'discord', platformPollId: vote.messageId });
    if (!message) return;

    const index = vote.answerId - 1;
    const existing = await this.votes.findOneBy({ messageId: message.id, voterId: vote.userId });
    if (!vote.added) {
      if (!existing) return;
      existing.optionIds = existing.optionIds.filter((i) => i !== index);
      if (existing.optionIds.length === 0) await this.votes.delete(existing.id);
      else await this.votes.save(existing);
      return;
    }
    if (existing) {
      existing.optionIds = [...new Set([...existing.optionIds, index])].sort((a, b) => a - b);
      await this.votes.save(existing);
      return;
    }
    const names = await this.discord.fetchUserNames(vote.userId);
    await this.votes.save({
      messageId: message.id,
      voterId: vote.userId,
      username: names?.username ?? null,
      displayName: names?.displayName ?? vote.userId,
      optionIds: [index],
    });
  }

  /** The poll's most recent rounds, newest first, with how many chats and voters each had. */
  async listRounds(pollId: number) {
    const rounds = await this.rounds.find({ where: { pollId }, order: { sentAt: 'DESC' }, take: ROUNDS_LISTED });
    if (!rounds.length) return [];
    const messages = await this.messages.find({ where: { roundId: In(rounds.map((r) => r.id)) } });
    const votes = messages.length ? await this.votes.find({ where: { messageId: In(messages.map((m) => m.id)) } }) : [];

    return rounds.map((r) => {
      const msgIds = new Set(messages.filter((m) => m.roundId === r.id).map((m) => m.id));
      const voters = new Set(votes.filter((v) => msgIds.has(v.messageId)).map((v) => v.voterId));
      return { ...r, chats: msgIds.size, voters: voters.size };
    });
  }

  /**
   * Everyone who answered the round, merged across chats (one person who voted in two chats appears
   * once, with the union of their answers), resolved to ProgComp users when that's configured. A
   * failed lookup still returns the voters, with `lookup: 'error'`. `byOption` lists each option's
   * voters' AtCoder handles, which is what organizers copy out.
   */
  async roundVoters(roundId: number) {
    const round = await this.rounds.findOneBy({ id: roundId });
    if (!round) throw new Error(`Envío #${roundId} no encontrado.`);

    const messages = await this.messages.find({ where: { roundId } });
    const votes = messages.length
      ? await this.votes.find({ where: { messageId: In(messages.map((m) => m.id)) }, order: { votedAt: 'ASC' } })
      : [];
    const chatTitles = new Map((await this.registry.findAllChats()).map((c) => [c.chatId, c.title]));
    const label = (m: PollMessage) =>
      m.platform === 'discord' ? this.discord.channelLabel(m.chatId) ?? m.chatId : chatTitles.get(m.chatId) ?? m.chatId;
    const messageById = new Map(messages.map((m) => [m.id, m]));
    const chatOf = new Map(messages.map((m) => [m.id, label(m)]));

    // Keyed by platform too: a Discord and a Telegram id are different people even if equal.
    const byVoter = new Map<string, RoundVoter>();
    for (const v of votes) {
      const chat = chatOf.get(v.messageId)!;
      const platform = messageById.get(v.messageId)!.platform;
      const key = `${platform}:${v.voterId}`;
      const prev = byVoter.get(key);
      if (!prev) {
        byVoter.set(key, {
          platform,
          voterId: v.voterId,
          username: v.username,
          displayName: v.displayName,
          optionIds: [...v.optionIds],
          options: [],
          chats: [chat],
          votedAt: v.votedAt,
          matchedBy: null,
          user: null,
        });
        continue;
      }
      // Votes are ordered oldest first, so the newest name wins.
      prev.username = v.username;
      prev.displayName = v.displayName;
      prev.votedAt = v.votedAt;
      prev.optionIds = [...new Set([...prev.optionIds, ...v.optionIds])].sort((a, b) => a - b);
      if (!prev.chats.includes(chat)) prev.chats.push(chat);
    }
    const voters = [...byVoter.values()];
    for (const v of voters) v.options = v.optionIds.map((i) => round.options[i] ?? `#${i}`);

    let lookup: 'ok' | 'disabled' | 'error' = 'disabled';
    let lookupError: string | null = null;
    if (this.progcomp.isEnabled() && voters.length) {
      try {
        for (const platform of ['telegram', 'discord'] as const) {
          const group = voters.filter((v) => v.platform === platform);
          if (!group.length) continue;
          const matches = await this.progcomp.lookupUsers(platform, group.map((v) => ({ id: v.voterId, username: v.username })));
          group.forEach((v, i) => Object.assign(v, matches[i]));
        }
        lookup = 'ok';
      } catch (err) {
        lookup = 'error';
        lookupError = err.message;
      }
    } else if (this.progcomp.isEnabled()) {
      lookup = 'ok';
    }

    const byOption = round.options.map((option, index) => {
      const chosen = voters.filter((v) => v.optionIds.includes(index));
      return {
        index,
        option,
        count: chosen.length,
        atcoderHandles: chosen.map((v) => v.user?.atcoderHandle).filter((h): h is string => Boolean(h)),
      };
    });

    return { round, chats: messages.map((m) => chatOf.get(m.id)), lookup, lookupError, voters, byOption };
  }
}
