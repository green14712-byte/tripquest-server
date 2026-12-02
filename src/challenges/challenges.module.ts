import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';

import { ContentTranslationsModule } from '../content-translations/content-translations.module';

import { ChallengesController } from './challenges.controller';

import { ChallengesService } from './challenges.service';

@Module({
  imports: [AuthModule, ContentTranslationsModule],

  controllers: [ChallengesController],

  providers: [ChallengesService],
})
export class ChallengesModule {}
