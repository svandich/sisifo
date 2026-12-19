import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * The copy of a round sent to one chat/channel. Votes arrive keyed by `platformPollId` only: Telegram's
 * poll id, or for Discord the poll's message id.
 */
@Entity('poll_messages')
@Index(['platform', 'platformPollId'], { unique: true })
export class PollMessage {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  roundId: number; // FK-by-convention to PollRound.id

  @Column()
  platform: 'telegram' | 'discord';

  @Column()
  chatId: string; // Telegram chat id / Discord channel id

  @Column({ type: 'varchar', nullable: true })
  threadId: string | null;

  @Column()
  messageId: string;

  @Column()
  platformPollId: string;
}
