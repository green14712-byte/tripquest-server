import { Module } from '@nestjs/common';

import { ConfigModule } from '@nestjs/config';

import { AutoTranslationService } from './auto-translation.service';

import { ContentTranslationsService } from './content-translations.service';

@Module({
  imports: [ConfigModule],

  providers: [AutoTranslationService, ContentTranslationsService],

  exports: [AutoTranslationService, ContentTranslationsService],
})
export class ContentTranslationsModule {}
