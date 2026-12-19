import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * One firing of a recurring poll (scheduled or "Enviar ahora"), across every chat it went to. The
 * question/options are snapshotted so votes stay readable after the poll is edited.
 */
@Entity('poll_rounds')
export class PollRound {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  pollId: number; // FK-by-convention to RecurringPoll.id

  @Column()
  question: string;

  @Column({ type: 'simple-json' })
  options: string[];

  @Column({ default: false })
  manual: boolean; // sent from the panel's "Enviar ahora", not by the schedule

  @Column({ type: 'datetime' })
  sentAt: Date;
}
