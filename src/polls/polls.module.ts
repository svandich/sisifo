import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RecurringPoll } from './entities/recurring-poll.entity';
import { PollRound } from './entities/poll-round.entity';
import { PollMessage } from './entities/poll-message.entity';
import { PollVote } from './entities/poll-vote.entity';
import { PollsService } from './polls.service';
import { PollHistoryService } from './poll-history.service';
import { CategoriesModule } from '../categories/categories.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { TelegramModule } from '../telegram/telegram.module';
import { SettingsModule } from '../settings/settings.module';
import { ProgCompModule } from '../progcomp/progcomp.module';
import { DiscordClientModule } from '../discord-client/discord-client.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([RecurringPoll, PollRound, PollMessage, PollVote]),
    CategoriesModule,
    SubscriptionsModule,
    TelegramModule,
    SettingsModule,
    ProgCompModule,
    DiscordClientModule,
  ],
  providers: [PollsService, PollHistoryService],
  exports: [PollsService, PollHistoryService],
})
export class PollsModule {}
