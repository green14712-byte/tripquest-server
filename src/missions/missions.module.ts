import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';

import { ContentTranslationsModule } from '../content-translations/content-translations.module';

import { MissionsController } from './missions.controller';
import { MissionsService } from './missions.service';

@Module({
  imports: [AuthModule, ContentTranslationsModule],
  controllers: [MissionsController],
  providers: [MissionsService],
})
export class MissionsModule {}
