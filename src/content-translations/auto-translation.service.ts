import { Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@nestjs/config';

import type { TranslationLocale } from './content-translations.types';

type GoogleTranslationResponse = {
  data?: {
    translations?: Array<{
      translatedText?: string;
      detectedSourceLanguage?: string;
    }>;
  };
};

@Injectable()
export class AutoTranslationService {
  private readonly logger = new Logger(AutoTranslationService.name);

  private readonly endpoint =
    'https://translation.googleapis.com/language/translate/v2';

  private readonly timeoutMs = 10000;

  constructor(private readonly configService: ConfigService) {}

  /*
   * Google Translation API 사용 가능 여부
   */
  isConfigured(): boolean {
    const apiKey = this.configService
      .get<string>('GOOGLE_TRANSLATION_API_KEY')
      ?.trim();

    return Boolean(apiKey);
  }

  /*
   * 여러 콘텐츠를 동일한 언어로 번역한다.
   *
   * API 요청 횟수를 줄이기 위해
   * 제목 / 설명 / 지역 등을 한 번에 전송한다.
   */
  async translateTexts(
    texts: string[],
    targetLocale: TranslationLocale,
  ): Promise<Array<string | null>> {
    if (texts.length === 0) {
      return [];
    }

    const fallback = texts.map(() => null);

    const apiKey = this.configService
      .get<string>('GOOGLE_TRANSLATION_API_KEY')
      ?.trim();

    if (!apiKey) {
      return fallback;
    }

    const target = targetLocale === 'zh-CN' ? 'zh-CN' : targetLocale;

    try {
      const response = await fetch(this.endpoint, {
        method: 'POST',

        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
        },

        body: JSON.stringify({
          q: texts,
          source: 'ko',
          target,
          format: 'text',
        }),

        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        /*
         * API 키나 외부 API의 상세 오류 본문은
         * 사용자 응답 및 로그에 직접 기록하지 않는다.
         */
        this.logger.warn(
          `Automatic translation failed. ` +
            `Target: ${target}, ` +
            `HTTP status: ${response.status}`,
        );

        return fallback;
      }

      const data = (await response.json()) as GoogleTranslationResponse;

      const translations = data.data?.translations;

      if (
        !Array.isArray(translations) ||
        translations.length !== texts.length
      ) {
        this.logger.warn(`Invalid translation response. Target: ${target}`);

        return fallback;
      }

      return translations.map((item) => {
        const translatedText = item.translatedText;

        if (typeof translatedText !== 'string' || !translatedText.trim()) {
          return null;
        }

        return translatedText.trim();
      });
    } catch {
      this.logger.warn(
        `Automatic translation request failed. Target: ${target}`,
      );

      return fallback;
    }
  }

  /*
   * 단일 콘텐츠 번역
   */
  async translateText(
    text: string,
    targetLocale: TranslationLocale,
  ): Promise<string | null> {
    const normalized = text.trim();

    if (!normalized) {
      return null;
    }

    const [translated] = await this.translateTexts([normalized], targetLocale);

    return translated ?? null;
  }
}
