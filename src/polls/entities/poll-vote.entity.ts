import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * A person's current answer on one poll message. Re-voting overwrites it; retracting deletes it.
 * Only non-anonymous polls produce these (Telegram doesn't tell bots who voted otherwise).
 */
@Entity('poll_votes')
@Index(['messageId', 'voterId'], { unique: true })
export class PollVote {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  messageId: number; // FK-by-convention to PollMessage.id

  @Column()
  voterId: string; // platform user id

  @Column({ type: 'varchar', nullable: true })
  username: string | null; // at vote time; may change later on the platform's side

  @Column()
  displayName: string;

  @Column({ type: 'simple-json' })
  optionIds: number[]; // indexes into the round's `options`

  @UpdateDateColumn()
  votedAt: Date;
}
