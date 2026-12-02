import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';

import { ContentTranslationsModule } from '../content-translations/content-translations.module';

import { UserBadgesController } from './user-badges.controller';
import { UserBadgesService } from './user-badges.service';

@Module({
  imports: [AuthModule, ContentTranslationsModule],

  controllers: [UserBadgesController],

  providers: [UserBadgesService],

  exports: [UserBadgesService],
})
export class UserBadgesModule {}
