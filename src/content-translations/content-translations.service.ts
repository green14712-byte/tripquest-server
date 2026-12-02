import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { createHash } from 'crypto';

import { db } from '../prisma/db';

import { AutoTranslationService } from './auto-translation.service';

import {
  API_LOCALE_MAP,
  DB_LOCALE_MAP,
  TRANSLATION_LOCALES,
  CHALLENGE_TRANSLATION_FIELDS,
  MISSION_TRANSLATION_FIELDS,
  BADGE_TRANSLATION_FIELDS,
  type BadgeTranslationField,
  type BadgeTranslationContent,
  type BadgeManualTranslation,
  type BadgeOriginalContent,
  type ChallengeBadgeOriginalContent,
  type BadgeVersionOriginalContent,
  type LocalizedBadgeContent,
  isTranslationLocale,
  normalizeContentLocale,
  type ChallengeManualTranslation,
  type ChallengeOriginalContent,
  type ChallengeTranslationContent,
  type ChallengeTranslationField,
  type MissionManualTranslation,
  type MissionOriginalContent,
  type MissionTranslationContent,
  type MissionTranslationField,
  type TranslationFieldValue,
  type TranslationLocale,
  type TranslationSource,
} from './content-translations.types';

/*
 * Challenge 번역 DB 레코드
 */
type ChallengeTranslationRecord = {
  id: number;
  locale: 'EN' | 'JA' | 'ZH_CN';

  title: string | null;
  titleSource: TranslationSource | null;
  titleSourceHash: string | null;

  description: string | null;
  descriptionSource: TranslationSource | null;
  descriptionSourceHash: string | null;

  region: string | null;
  regionSource: TranslationSource | null;
  regionSourceHash: string | null;
};

/*
 * Challenge 번역 저장용 데이터
 */
type ChallengeTranslationValues = {
  title: string | null;
  titleSource: TranslationSource | null;
  titleSourceHash: string | null;

  description: string | null;
  descriptionSource: TranslationSource | null;
  descriptionSourceHash: string | null;

  region: string | null;
  regionSource: TranslationSource | null;
  regionSourceHash: string | null;
};

/*
 * Mission 번역 DB 레코드
 */
type MissionTranslationRecord = {
  id: number;
  locale: 'EN' | 'JA' | 'ZH_CN';

  title: string | null;
  titleSource: TranslationSource | null;
  titleSourceHash: string | null;

  description: string | null;
  descriptionSource: TranslationSource | null;
  descriptionSourceHash: string | null;

  address: string | null;
  addressSource: TranslationSource | null;
  addressSourceHash: string | null;

  qrLocationNote: string | null;
  qrLocationNoteSource: TranslationSource | null;
  qrLocationNoteSourceHash: string | null;
};

/*
 * Mission 번역 저장용 데이터
 */
type MissionTranslationValues = {
  title: string | null;
  titleSource: TranslationSource | null;
  titleSourceHash: string | null;

  description: string | null;
  descriptionSource: TranslationSource | null;
  descriptionSourceHash: string | null;

  address: string | null;
  addressSource: TranslationSource | null;
  addressSourceHash: string | null;

  qrLocationNote: string | null;
  qrLocationNoteSource: TranslationSource | null;
  qrLocationNoteSourceHash: string | null;
};

/*
 * 전체 콘텐츠 일괄 번역 대상
 */
type BulkTranslationTarget = {
  contentType: 'CHALLENGE' | 'MISSION' | 'CHALLENGE_BADGE' | 'BADGE_VERSION';
  contentId: number;
};

/*
 * 전체 콘텐츠 일괄 번역 개별 처리 결과
 *
 * SUCCESS:
 * 번역 성공
 *
 * UP_TO_DATE:
 * 추가로 번역할 항목 없음
 *
 * PARTIAL:
 * 일부 번역 실패
 *
 * FAILED:
 * 번역 대상 필드 전체 실패
 *
 * ERROR:
 * 요청 처리 중 예외 발생
 * 실제 저장 여부를 확인해야 한다.
 */
type BulkTranslationItemResult = {
  contentType: BulkTranslationTarget['contentType'];
  contentId: number;
  locale: TranslationLocale;

  status: 'SUCCESS' | 'UP_TO_DATE' | 'PARTIAL' | 'FAILED' | 'ERROR';

  translatedCount: number;
  failedCount: number;

  message: string;
};

type BadgeTarget = { kind: 'challenge' | 'version'; id: number };
type BadgeTranslationValues = {
  name: string | null;
  nameSource: TranslationSource | null;
  nameSourceHash: string | null;
  description: string | null;
  descriptionSource: TranslationSource | null;
  descriptionSourceHash: string | null;
};
type BadgeTranslationRecord = BadgeTranslationValues & {
  id: number;
  locale: 'EN' | 'JA' | 'ZH_CN';
};

@Injectable()
export class ContentTranslationsService {
  private readonly logger = new Logger(ContentTranslationsService.name);

  /*
   * 동일 Challenge의 중복 일괄 번역 요청 방지
   *
   * 현재 서버 프로세스 내에서만 동작한다.
   */
  private readonly bulkTranslationLocks = new Set<number>();

  constructor(
    private readonly autoTranslationService: AutoTranslationService,
  ) {}

  /*
   * ==========================================================
   * 공통 번역 처리
   * ==========================================================
   */

  /*
   * 콘텐츠 원본 해시 생성
   */
  private createSourceHash(value: string): string {
    return createHash('sha256').update(value.trim(), 'utf8').digest('hex');
  }

  /*
   * 빈 문자열은 NULL로 통일한다.
   */
  private normalizeText(value: string | null | undefined): string | null {
    if (typeof value !== 'string') {
      return null;
    }

    const trimmed = value.trim();

    return trimmed || null;
  }

  /*
   * 번역 대상 언어 확인
   */
  private ensureTranslationLocale(locale: unknown): TranslationLocale {
    if (!isTranslationLocale(locale)) {
      throw new BadRequestException('지원하지 않는 번역 언어입니다.');
    }

    return locale;
  }

  /*
   * 기관 소유 Challenge 조회
   */
  private async getOwnedChallenge(challengeId: number, institutionId: number) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException('Challenge를 찾을 수 없습니다.');
    }

    if (challenge.institutionId !== institutionId) {
      throw new ForbiddenException(
        '본인 기관의 Challenge만 번역할 수 있습니다.',
      );
    }

    return challenge;
  }

  /*
   * 기관 소유 Mission 조회
   *
   * Mission의 상위 Challenge를 조회하여
   * 기관 소유권을 확인한다.
   */
  private async getOwnedMission(missionId: number, institutionId: number) {
    const mission = await db.orm.public.Mission.first({
      id: missionId,
    });

    if (!mission) {
      throw new NotFoundException('Mission을 찾을 수 없습니다.');
    }

    const challenge = await this.getOwnedChallenge(
      mission.challengeId,
      institutionId,
    );

    return {
      mission,
      challenge,
    };
  }

  /*
   * 종료 또는 보관된 Challenge는
   * 번역 내용을 수정할 수 없다.
   *
   * DRAFT / ACTIVE / PAUSED에서는 허용한다.
   */
  private ensureChallengeTranslationAllowed(status: string) {
    if (status === 'ENDED' || status === 'ARCHIVED') {
      throw new BadRequestException(
        '종료되거나 보관된 Challenge는 번역을 수정할 수 없습니다.',
      );
    }
  }

  /*
   * 비어 있는 번역 필드
   */
  private emptyField(): TranslationFieldValue {
    return {
      value: null,
      source: null,
      sourceHash: null,
    };
  }

  /*
   * 기관 직접 번역 처리
   *
   * undefined: 기존 번역 유지
   * null / 빈 문자열: 기존 번역 제거
   * 문자열: MANUAL 번역으로 저장
   */
  private createManualField(
    original: string | null,
    input: string | null | undefined,
    existing: TranslationFieldValue,
  ): TranslationFieldValue {
    if (input === undefined) {
      return existing;
    }

    const normalized = this.normalizeText(input);

    if (!normalized) {
      return this.emptyField();
    }

    const originalText = this.normalizeText(original);

    return {
      value: normalized,

      source: 'MANUAL',

      sourceHash: originalText ? this.createSourceHash(originalText) : null,
    };
  }

  /*
   * 자동 번역이 필요한 항목인지 확인
   *
   * 직접 번역과 최신 자동 번역은 제외한다.
   */
  private requiresAutoTranslation(
    original: string | null,
    existing: TranslationFieldValue,
  ): boolean {
    const originalText = this.normalizeText(original);

    if (!originalText) {
      return false;
    }

    if (existing.source === 'MANUAL' && this.normalizeText(existing.value)) {
      return false;
    }

    if (!this.normalizeText(existing.value)) {
      return true;
    }

    if (existing.source !== 'AUTO') {
      return true;
    }

    return existing.sourceHash !== this.createSourceHash(originalText);
  }

  /*
   * 여행자 화면에 표시할 번역 선택
   *
   * 우선순위:
   *
   * 1. MANUAL 번역
   * 2. 현재 원본과 일치하는 AUTO 번역
   * 3. 한국어 원본
   */
  private resolveTranslatedValue(
    original: string | null,
    translation: TranslationFieldValue,
  ): string | null {
    const originalText = this.normalizeText(original);

    const translatedText = this.normalizeText(translation.value);

    /*
     * 원본이 삭제된 경우
     * 과거 번역을 표시하지 않는다.
     */
    if (!originalText) {
      return original;
    }

    if (!translatedText) {
      return original;
    }

    if (translation.source === 'MANUAL') {
      return translatedText;
    }

    if (
      translation.source === 'AUTO' &&
      translation.sourceHash === this.createSourceHash(originalText)
    ) {
      return translatedText;
    }

    return original;
  }

  /*
   * ==========================================================
   * Challenge 번역 처리
   * ==========================================================
   */

  /*
   * Challenge DB 레코드에서 번역 필드 추출
   */
  private readChallengeField(
    record: ChallengeTranslationRecord | null | undefined,
    field: ChallengeTranslationField,
  ): TranslationFieldValue {
    if (!record) {
      return this.emptyField();
    }

    switch (field) {
      case 'title':
        return {
          value: record.title,
          source: record.titleSource,
          sourceHash: record.titleSourceHash,
        };

      case 'description':
        return {
          value: record.description,
          source: record.descriptionSource,
          sourceHash: record.descriptionSourceHash,
        };

      case 'region':
        return {
          value: record.region,
          source: record.regionSource,
          sourceHash: record.regionSourceHash,
        };
    }
  }

  /*
   * Challenge 번역 필드의 DB 저장용 값 생성
   */
  private toChallengeValues(
    title: TranslationFieldValue,
    description: TranslationFieldValue,
    region: TranslationFieldValue,
  ): ChallengeTranslationValues {
    return {
      title: title.value,
      titleSource: title.source,
      titleSourceHash: title.sourceHash,

      description: description.value,
      descriptionSource: description.source,
      descriptionSourceHash: description.sourceHash,

      region: region.value,
      regionSource: region.source,
      regionSourceHash: region.sourceHash,
    };
  }

  /*
   * 단일 Challenge 번역 레코드 조회
   */
  private async findChallengeTranslation(
    challengeId: number,
    locale: TranslationLocale,
  ) {
    return db.orm.public.ChallengeTranslation.first({
      challengeId,
      locale: DB_LOCALE_MAP[locale],
    });
  }

  /*
   * Challenge 번역 레코드를
   * 프론트엔드 응답 형식으로 변환
   */
  private serializeChallengeTranslation(
    record: ChallengeTranslationRecord,
  ): ChallengeTranslationContent {
    return {
      locale: API_LOCALE_MAP[record.locale],

      title: this.readChallengeField(record, 'title'),

      description: this.readChallengeField(record, 'description'),

      region: this.readChallengeField(record, 'region'),
    };
  }

  /*
   * Challenge 번역 결과 저장
   */
  private async saveChallengeTranslation(
    challengeId: number,
    locale: TranslationLocale,
    values: ChallengeTranslationValues,
  ) {
    const existing = await this.findChallengeTranslation(challengeId, locale);

    if (existing) {
      const updated = await db.orm.public.ChallengeTranslation.where({
        id: existing.id,
      }).update(values);

      if (!updated) {
        throw new NotFoundException(
          '수정할 Challenge 번역을 찾을 수 없습니다.',
        );
      }

      return updated;
    }

    return db.orm.public.ChallengeTranslation.create({
      challengeId,

      locale: DB_LOCALE_MAP[locale],

      ...values,
    });
  }

  /*
   * 기관용 Challenge 번역 전체 조회
   */
  async getInstitutionChallengeTranslations(
    challengeId: number,
    institutionId: number,
  ) {
    const challenge = await this.getOwnedChallenge(challengeId, institutionId);

    const translations: ChallengeTranslationContent[] = [];

    for (const locale of TRANSLATION_LOCALES) {
      const record = await this.findChallengeTranslation(challengeId, locale);

      if (record) {
        translations.push(this.serializeChallengeTranslation(record));
      } else {
        translations.push({
          locale,

          title: this.emptyField(),

          description: this.emptyField(),

          region: this.emptyField(),
        });
      }
    }

    return {
      challengeId,

      original: {
        title: challenge.title,

        description: challenge.description,

        region: challenge.region,
      },

      translations,

      autoTranslationConfigured: this.autoTranslationService.isConfigured(),
    };
  }

  /*
   * 기관 직접 Challenge 번역 저장
   */
  async saveManualChallengeTranslation(
    challengeId: number,
    institutionId: number,
    requestedLocale: string,
    input: ChallengeManualTranslation,
  ) {
    const locale = this.ensureTranslationLocale(requestedLocale);

    const challenge = await this.getOwnedChallenge(challengeId, institutionId);

    this.ensureChallengeTranslationAllowed(challenge.status);

    const existing = await this.findChallengeTranslation(challengeId, locale);

    const title = this.createManualField(
      challenge.title,
      input.title,
      this.readChallengeField(existing, 'title'),
    );

    const description = this.createManualField(
      challenge.description,
      input.description,
      this.readChallengeField(existing, 'description'),
    );

    const region = this.createManualField(
      challenge.region,
      input.region,
      this.readChallengeField(existing, 'region'),
    );

    const saved = await this.saveChallengeTranslation(
      challengeId,
      locale,
      this.toChallengeValues(title, description, region),
    );

    return {
      message: 'Challenge 번역이 저장되었습니다.',

      challengeId,

      translation: this.serializeChallengeTranslation(saved),
    };
  }

  /*
   * Challenge 선택 언어 자동 번역
   */
  async generateChallengeTranslation(
    challengeId: number,
    institutionId: number,
    requestedLocale: string,
  ) {
    const locale = this.ensureTranslationLocale(requestedLocale);

    const challenge = await this.getOwnedChallenge(challengeId, institutionId);

    this.ensureChallengeTranslationAllowed(challenge.status);

    const original: ChallengeOriginalContent = {
      title: challenge.title,

      description: challenge.description,

      region: challenge.region,
    };

    const existing = await this.findChallengeTranslation(challengeId, locale);

    const pendingFields: Array<{
      field: ChallengeTranslationField;
      text: string;
      sourceHash: string;
    }> = [];

    /*
     * 자동 번역이 필요한 필드만 수집한다.
     */
    for (const field of CHALLENGE_TRANSLATION_FIELDS) {
      const originalText = this.normalizeText(original[field]);

      if (!originalText) {
        continue;
      }

      const existingField = this.readChallengeField(existing, field);

      if (!this.requiresAutoTranslation(originalText, existingField)) {
        continue;
      }

      pendingFields.push({
        field,

        text: originalText,

        sourceHash: this.createSourceHash(originalText),
      });
    }

    /*
     * 번역 대상이 없으면 외부 API를 호출하지 않는다.
     */
    if (pendingFields.length === 0) {
      return {
        message: '추가로 번역할 항목이 없습니다.',

        challengeId,

        locale,

        translatedCount: 0,

        failedCount: 0,

        translation: existing
          ? this.serializeChallengeTranslation(existing)
          : null,
      };
    }

    /*
     * 자동 번역 API 설정 확인
     */
    if (!this.autoTranslationService.isConfigured()) {
      return {
        message: '자동 번역 API가 설정되지 않았습니다.',

        challengeId,

        locale,

        translatedCount: 0,

        failedCount: pendingFields.length,

        translation: existing
          ? this.serializeChallengeTranslation(existing)
          : null,
      };
    }

    /*
     * Google Translation API 요청
     */
    const translatedTexts = await this.autoTranslationService.translateTexts(
      pendingFields.map((item) => item.text),
      locale,
    );

    /*
     * 번역 처리 중 변경된 내용이 있을 수 있으므로
     * 최신 원본과 기존 번역을 다시 조회한다.
     */
    const latestChallenge = await this.getOwnedChallenge(
      challengeId,
      institutionId,
    );

    this.ensureChallengeTranslationAllowed(latestChallenge.status);

    const latestRecord = await this.findChallengeTranslation(
      challengeId,
      locale,
    );

    const nextFields: Record<ChallengeTranslationField, TranslationFieldValue> =
      {
        title: this.readChallengeField(latestRecord, 'title'),

        description: this.readChallengeField(latestRecord, 'description'),

        region: this.readChallengeField(latestRecord, 'region'),
      };

    let translatedCount = 0;

    let failedCount = 0;

    for (let index = 0; index < pendingFields.length; index += 1) {
      const pending = pendingFields[index];

      const translated = this.normalizeText(translatedTexts[index]);

      const currentField = nextFields[pending.field];

      /*
       * 기관 직접 번역 보호
       */
      if (
        currentField.source === 'MANUAL' &&
        this.normalizeText(currentField.value)
      ) {
        continue;
      }

      const currentOriginal = this.normalizeText(
        latestChallenge[pending.field],
      );

      /*
       * 번역 도중 원본이 변경되었다면
       * 이전 원본의 번역은 저장하지 않는다.
       */
      if (
        !currentOriginal ||
        this.createSourceHash(currentOriginal) !== pending.sourceHash
      ) {
        failedCount += 1;

        continue;
      }

      if (!translated) {
        failedCount += 1;

        continue;
      }

      nextFields[pending.field] = {
        value: translated,

        source: 'AUTO',

        sourceHash: pending.sourceHash,
      };

      translatedCount += 1;
    }

    /*
     * 유효한 자동 번역 결과가 없다면
     * 기존 레코드를 변경하지 않는다.
     */
    if (translatedCount === 0) {
      return {
        message:
          failedCount > 0
            ? '자동 번역을 완료하지 못했습니다.'
            : '기존 번역이 유지되었습니다.',

        challengeId,

        locale,

        translatedCount,

        failedCount,

        translation: latestRecord
          ? this.serializeChallengeTranslation(latestRecord)
          : null,
      };
    }

    const saved = await this.saveChallengeTranslation(
      challengeId,
      locale,
      this.toChallengeValues(
        nextFields.title,
        nextFields.description,
        nextFields.region,
      ),
    );

    return {
      message:
        failedCount > 0
          ? '일부 항목의 자동 번역이 완료되었습니다.'
          : '자동 번역이 완료되었습니다.',

      challengeId,

      locale,

      translatedCount,

      failedCount,

      translation: this.serializeChallengeTranslation(saved),
    };
  }

  /*
   * Challenge 전체 언어 자동 번역
   */
  async generateAllChallengeTranslations(
    challengeId: number,
    institutionId: number,
  ) {
    const challenge = await this.getOwnedChallenge(challengeId, institutionId);

    this.ensureChallengeTranslationAllowed(challenge.status);

    const results = [];

    for (const locale of TRANSLATION_LOCALES) {
      const result = await this.generateChallengeTranslation(
        challengeId,
        institutionId,
        locale,
      );

      results.push(result);
    }

    return {
      message: 'Challenge 다국어 번역 처리가 완료되었습니다.',

      challengeId,

      results,
    };
  }

  /*
   * 여행자용 Challenge 다국어 콘텐츠 반환
   */
  async localizeChallenge<
    T extends ChallengeOriginalContent & {
      id: number;
    },
  >(challenge: T, requestedLocale: unknown): Promise<T> {
    const locale = normalizeContentLocale(requestedLocale);

    if (locale === 'ko') {
      return challenge;
    }

    const translation = await this.findChallengeTranslation(
      challenge.id,
      locale,
    );

    if (!translation) {
      return challenge;
    }

    return {
      ...challenge,

      title:
        this.resolveTranslatedValue(
          challenge.title,
          this.readChallengeField(translation, 'title'),
        ) ?? challenge.title,

      description: this.resolveTranslatedValue(
        challenge.description,
        this.readChallengeField(translation, 'description'),
      ),

      region: this.resolveTranslatedValue(
        challenge.region,
        this.readChallengeField(translation, 'region'),
      ),
    };
  }

  /*
   * 여행자용 Challenge 목록 번역
   */
  async localizeChallenges<
    T extends ChallengeOriginalContent & {
      id: number;
    },
  >(challenges: T[], requestedLocale: unknown): Promise<T[]> {
    const locale = normalizeContentLocale(requestedLocale);

    if (locale === 'ko') {
      return challenges;
    }

    return Promise.all(
      challenges.map((challenge) => this.localizeChallenge(challenge, locale)),
    );
  }

  /*
   * ==========================================================
   * Mission 번역 처리
   * ==========================================================
   */

  /*
   * Mission DB 레코드에서 번역 필드 추출
   */
  private readMissionField(
    record: MissionTranslationRecord | null | undefined,
    field: MissionTranslationField,
  ): TranslationFieldValue {
    if (!record) {
      return this.emptyField();
    }

    switch (field) {
      case 'title':
        return {
          value: record.title,

          source: record.titleSource,

          sourceHash: record.titleSourceHash,
        };

      case 'description':
        return {
          value: record.description,

          source: record.descriptionSource,

          sourceHash: record.descriptionSourceHash,
        };

      case 'address':
        return {
          value: record.address,

          source: record.addressSource,

          sourceHash: record.addressSourceHash,
        };

      case 'qrLocationNote':
        return {
          value: record.qrLocationNote,

          source: record.qrLocationNoteSource,

          sourceHash: record.qrLocationNoteSourceHash,
        };
    }
  }

  /*
   * Mission 번역 필드의 DB 저장용 값 생성
   */
  private toMissionValues(
    title: TranslationFieldValue,
    description: TranslationFieldValue,
    address: TranslationFieldValue,
    qrLocationNote: TranslationFieldValue,
  ): MissionTranslationValues {
    return {
      title: title.value,

      titleSource: title.source,

      titleSourceHash: title.sourceHash,

      description: description.value,

      descriptionSource: description.source,

      descriptionSourceHash: description.sourceHash,

      address: address.value,

      addressSource: address.source,

      addressSourceHash: address.sourceHash,

      qrLocationNote: qrLocationNote.value,

      qrLocationNoteSource: qrLocationNote.source,

      qrLocationNoteSourceHash: qrLocationNote.sourceHash,
    };
  }

  /*
   * 변경할 Mission 번역 필드만 추출한다.
   */
  private toMissionFieldValues(
    field: MissionTranslationField,
    translation: TranslationFieldValue,
  ): Partial<MissionTranslationValues> {
    switch (field) {
      case 'title':
        return {
          title: translation.value,

          titleSource: translation.source,

          titleSourceHash: translation.sourceHash,
        };

      case 'description':
        return {
          description: translation.value,

          descriptionSource: translation.source,

          descriptionSourceHash: translation.sourceHash,
        };

      case 'address':
        return {
          address: translation.value,

          addressSource: translation.source,

          addressSourceHash: translation.sourceHash,
        };

      case 'qrLocationNote':
        return {
          qrLocationNote: translation.value,

          qrLocationNoteSource: translation.source,

          qrLocationNoteSourceHash: translation.sourceHash,
        };
    }
  }

  /*
   * 단일 Mission 번역 레코드 조회
   */
  private async findMissionTranslation(
    missionId: number,
    locale: TranslationLocale,
  ) {
    return db.orm.public.MissionTranslation.first({
      missionId,

      locale: DB_LOCALE_MAP[locale],
    });
  }

  /*
   * Mission 번역 레코드를
   * 프론트엔드 응답 형식으로 변환
   */
  private serializeMissionTranslation(
    record: MissionTranslationRecord,
  ): MissionTranslationContent {
    return {
      locale: API_LOCALE_MAP[record.locale],

      title: this.readMissionField(record, 'title'),

      description: this.readMissionField(record, 'description'),

      address: this.readMissionField(record, 'address'),

      qrLocationNote: this.readMissionField(record, 'qrLocationNote'),
    };
  }

  /*
   * Mission 번역 결과 저장
   *
   * 기존 레코드는 변경된 필드만 수정한다.
   */
  private async saveMissionTranslation(
    missionId: number,
    locale: TranslationLocale,
    values: Partial<MissionTranslationValues>,
  ) {
    const existing = await this.findMissionTranslation(missionId, locale);

    if (existing) {
      if (Object.keys(values).length === 0) {
        return existing;
      }

      const updated = await db.orm.public.MissionTranslation.where({
        id: existing.id,
      }).update(values);

      if (!updated) {
        throw new NotFoundException('수정할 Mission 번역을 찾을 수 없습니다.');
      }

      return updated;
    }

    const emptyValues = this.toMissionValues(
      this.emptyField(),
      this.emptyField(),
      this.emptyField(),
      this.emptyField(),
    );

    return db.orm.public.MissionTranslation.create({
      missionId,

      locale: DB_LOCALE_MAP[locale],

      ...emptyValues,

      ...values,
    });
  }

  /*
   * 기관용 Mission 번역 전체 조회
   */
  async getInstitutionMissionTranslations(
    missionId: number,
    institutionId: number,
  ) {
    const { mission, challenge } = await this.getOwnedMission(
      missionId,
      institutionId,
    );

    const translations: MissionTranslationContent[] = [];

    for (const locale of TRANSLATION_LOCALES) {
      const record = await this.findMissionTranslation(missionId, locale);

      if (record) {
        translations.push(this.serializeMissionTranslation(record));
      } else {
        translations.push({
          locale,

          title: this.emptyField(),

          description: this.emptyField(),

          address: this.emptyField(),

          qrLocationNote: this.emptyField(),
        });
      }
    }

    return {
      missionId,

      challengeId: challenge.id,

      original: {
        title: mission.title,

        description: mission.description,

        address: mission.address,

        qrLocationNote: mission.qrLocationNote,
      },

      translations,

      autoTranslationConfigured: this.autoTranslationService.isConfigured(),
    };
  }

  /*
   * 기관 직접 Mission 번역 저장
   */
  async saveManualMissionTranslation(
    missionId: number,
    institutionId: number,
    requestedLocale: string,
    input: MissionManualTranslation,
  ) {
    const locale = this.ensureTranslationLocale(requestedLocale);

    const { mission, challenge } = await this.getOwnedMission(
      missionId,
      institutionId,
    );

    this.ensureChallengeTranslationAllowed(challenge.status);

    const existing = await this.findMissionTranslation(missionId, locale);

    const original: MissionOriginalContent = {
      title: mission.title,

      description: mission.description,

      address: mission.address,

      qrLocationNote: mission.qrLocationNote,
    };

    const values: Partial<MissionTranslationValues> = {};

    /*
     * 요청된 번역 필드만 수정한다.
     */
    for (const field of MISSION_TRANSLATION_FIELDS) {
      const inputValue = input[field];

      if (inputValue === undefined) {
        continue;
      }

      const nextField = this.createManualField(
        original[field],
        inputValue,
        this.readMissionField(existing, field),
      );

      Object.assign(values, this.toMissionFieldValues(field, nextField));
    }

    if (Object.keys(values).length === 0) {
      return {
        message: '변경된 번역 내용이 없습니다.',

        missionId,

        challengeId: challenge.id,

        translation: existing
          ? this.serializeMissionTranslation(existing)
          : {
              locale,

              title: this.emptyField(),

              description: this.emptyField(),

              address: this.emptyField(),

              qrLocationNote: this.emptyField(),
            },
      };
    }

    /*
     * 저장 직전 소유권 및 운영 상태 확인
     */
    const latest = await this.getOwnedMission(missionId, institutionId);

    this.ensureChallengeTranslationAllowed(latest.challenge.status);

    const saved = await this.saveMissionTranslation(missionId, locale, values);

    return {
      message: 'Mission 번역이 저장되었습니다.',

      missionId,

      challengeId: challenge.id,

      translation: this.serializeMissionTranslation(saved),
    };
  }

  /*
   * Mission 선택 언어 자동 번역
   */
  async generateMissionTranslation(
    missionId: number,
    institutionId: number,
    requestedLocale: string,
  ) {
    const locale = this.ensureTranslationLocale(requestedLocale);

    const { mission, challenge } = await this.getOwnedMission(
      missionId,
      institutionId,
    );

    this.ensureChallengeTranslationAllowed(challenge.status);

    const original: MissionOriginalContent = {
      title: mission.title,

      description: mission.description,

      address: mission.address,

      qrLocationNote: mission.qrLocationNote,
    };

    const existing = await this.findMissionTranslation(missionId, locale);

    const pendingFields: Array<{
      field: MissionTranslationField;
      text: string;
      sourceHash: string;
    }> = [];

    /*
     * 자동 번역이 필요한 필드만 수집한다.
     */
    for (const field of MISSION_TRANSLATION_FIELDS) {
      const originalText = this.normalizeText(original[field]);

      if (!originalText) {
        continue;
      }

      const existingField = this.readMissionField(existing, field);

      if (!this.requiresAutoTranslation(originalText, existingField)) {
        continue;
      }

      pendingFields.push({
        field,

        text: originalText,

        sourceHash: this.createSourceHash(originalText),
      });
    }

    /*
     * 번역 대상이 없다면 API 호출 생략
     */
    if (pendingFields.length === 0) {
      return {
        message: '추가로 번역할 항목이 없습니다.',

        missionId,

        challengeId: challenge.id,

        locale,

        translatedCount: 0,

        failedCount: 0,

        translation: existing
          ? this.serializeMissionTranslation(existing)
          : null,
      };
    }

    if (!this.autoTranslationService.isConfigured()) {
      return {
        message: '자동 번역 API가 설정되지 않았습니다.',

        missionId,

        challengeId: challenge.id,

        locale,

        translatedCount: 0,

        failedCount: pendingFields.length,

        translation: existing
          ? this.serializeMissionTranslation(existing)
          : null,
      };
    }

    /*
     * Google Translation API 요청
     *
     * 좌표, QR 토큰, 사진 정보,
     * 인증 반경은 전송하지 않는다.
     */
    const translatedTexts = await this.autoTranslationService.translateTexts(
      pendingFields.map((item) => item.text),
      locale,
    );

    /*
     * 번역 중 변경된 원본 및 기존 번역 확인
     */
    const latest = await this.getOwnedMission(missionId, institutionId);

    const latestMission = latest.mission;

    const latestChallenge = latest.challenge;

    this.ensureChallengeTranslationAllowed(latestChallenge.status);

    const latestRecord = await this.findMissionTranslation(missionId, locale);

    const values: Partial<MissionTranslationValues> = {};

    let translatedCount = 0;

    let failedCount = 0;

    for (let index = 0; index < pendingFields.length; index += 1) {
      const pending = pendingFields[index];

      const translated = this.normalizeText(translatedTexts[index]);

      const currentField = this.readMissionField(latestRecord, pending.field);

      /*
       * 기관 직접 번역 보호
       */
      if (
        currentField.source === 'MANUAL' &&
        this.normalizeText(currentField.value)
      ) {
        continue;
      }

      const currentOriginal = this.normalizeText(latestMission[pending.field]);

      /*
       * 원본이 변경된 경우
       * 이전 원본의 번역 결과는 저장하지 않는다.
       */
      if (
        !currentOriginal ||
        this.createSourceHash(currentOriginal) !== pending.sourceHash
      ) {
        failedCount += 1;

        continue;
      }

      /*
       * 이미 다른 요청으로 최신 번역이
       * 저장되었다면 중복 저장하지 않는다.
       */
      if (!this.requiresAutoTranslation(currentOriginal, currentField)) {
        continue;
      }

      if (!translated) {
        failedCount += 1;

        continue;
      }

      const nextField: TranslationFieldValue = {
        value: translated,

        source: 'AUTO',

        sourceHash: pending.sourceHash,
      };

      Object.assign(
        values,
        this.toMissionFieldValues(pending.field, nextField),
      );

      translatedCount += 1;
    }

    /*
     * 유효한 결과가 없으면 DB 변경 생략
     */
    if (translatedCount === 0) {
      return {
        message:
          failedCount > 0
            ? '자동 번역을 완료하지 못했습니다.'
            : '기존 번역이 유지되었습니다.',

        missionId,

        challengeId: latestChallenge.id,

        locale,

        translatedCount,

        failedCount,

        translation: latestRecord
          ? this.serializeMissionTranslation(latestRecord)
          : null,
      };
    }

    const saved = await this.saveMissionTranslation(missionId, locale, values);

    return {
      message:
        failedCount > 0
          ? '일부 Mission 항목의 자동 번역이 완료되었습니다.'
          : 'Mission 자동 번역이 완료되었습니다.',

      missionId,

      challengeId: latestChallenge.id,

      locale,

      translatedCount,

      failedCount,

      translation: this.serializeMissionTranslation(saved),
    };
  }

  /*
   * Mission 전체 언어 자동 번역
   */
  async generateAllMissionTranslations(
    missionId: number,
    institutionId: number,
  ) {
    const { challenge } = await this.getOwnedMission(missionId, institutionId);

    this.ensureChallengeTranslationAllowed(challenge.status);

    const results = [];

    for (const locale of TRANSLATION_LOCALES) {
      const result = await this.generateMissionTranslation(
        missionId,
        institutionId,
        locale,
      );

      results.push(result);
    }

    return {
      message: 'Mission 다국어 번역 처리가 완료되었습니다.',

      missionId,

      challengeId: challenge.id,

      results,
    };
  }

  /*
   * 여행자용 Mission 다국어 콘텐츠 반환
   *
   * 제목, 설명, 주소, QR 설치 위치 안내만
   * 선택한 언어에 맞춰 변경한다.
   */
  async localizeMission<
    T extends MissionOriginalContent & {
      id: number;
    },
  >(mission: T, requestedLocale: unknown): Promise<T> {
    const locale = normalizeContentLocale(requestedLocale);

    if (locale === 'ko') {
      return mission;
    }

    const translation = await this.findMissionTranslation(mission.id, locale);

    if (!translation) {
      return mission;
    }

    return {
      ...mission,

      title:
        this.resolveTranslatedValue(
          mission.title,
          this.readMissionField(translation, 'title'),
        ) ?? mission.title,

      description: this.resolveTranslatedValue(
        mission.description,
        this.readMissionField(translation, 'description'),
      ),

      address: this.resolveTranslatedValue(
        mission.address,
        this.readMissionField(translation, 'address'),
      ),

      qrLocationNote: this.resolveTranslatedValue(
        mission.qrLocationNote,
        this.readMissionField(translation, 'qrLocationNote'),
      ),
    };
  }

  /*
   * 여행자용 Mission 목록 번역
   */
  async localizeMissions<
    T extends MissionOriginalContent & {
      id: number;
    },
  >(missions: T[], requestedLocale: unknown): Promise<T[]> {
    const locale = normalizeContentLocale(requestedLocale);

    if (locale === 'ko') {
      return missions;
    }

    return Promise.all(
      missions.map((mission) => this.localizeMission(mission, locale)),
    );
  }

  /*
   * ==========================================================
   * Challenge + Mission + 배지 전체 콘텐츠 일괄 자동 번역
   * ==========================================================
   */

  /*
   * 번역 결과 상태 분류
   */
  private getBulkTranslationItemStatus(
    translatedCount: number,
    failedCount: number,
  ): BulkTranslationItemResult['status'] {
    if (failedCount === 0) {
      return translatedCount > 0 ? 'SUCCESS' : 'UP_TO_DATE';
    }

    return translatedCount > 0 ? 'PARTIAL' : 'FAILED';
  }

  /*
   * 현재 Challenge에 소속된 Mission인지 확인
   */
  private async ensureBulkMissionBelongsToChallenge(
    missionId: number,
    challengeId: number,
    institutionId: number,
  ) {
    const { mission, challenge } = await this.getOwnedMission(
      missionId,
      institutionId,
    );

    if (mission.challengeId !== challengeId || challenge.id !== challengeId) {
      throw new ForbiddenException(
        '현재 Challenge에 소속된 Mission만 번역할 수 있습니다.',
      );
    }

    this.ensureChallengeTranslationAllowed(challenge.status);
  }

  /*
   * 일괄 번역의 단일 대상 및 언어 처리
   *
   * 기존 Challenge / Mission 자동 번역 함수를
   * 그대로 재사용한다.
   *
   * 하나의 콘텐츠에서 예외가 발생하더라도
   * 다른 콘텐츠의 번역을 처리할 수 있도록
   * 개별 결과를 반환한다.
   */
  private async generateBulkTranslationItem(
    target: BulkTranslationTarget,
    challengeId: number,
    institutionId: number,
    locale: TranslationLocale,
  ): Promise<BulkTranslationItemResult> {
    try {
      let result: {
        translatedCount: number;
        failedCount: number;
        message: string;
      };

      switch (target.contentType) {
        case 'CHALLENGE':
          if (target.contentId !== challengeId) {
            throw new ForbiddenException(
              '현재 Challenge만 번역할 수 있습니다.',
            );
          }
          result = await this.generateChallengeTranslation(
            challengeId,
            institutionId,
            locale,
          );
          break;
        case 'MISSION':
          await this.ensureBulkMissionBelongsToChallenge(
            target.contentId,
            challengeId,
            institutionId,
          );
          result = await this.generateMissionTranslation(
            target.contentId,
            institutionId,
            locale,
          );
          break;
        case 'CHALLENGE_BADGE':
          if (target.contentId !== challengeId) {
            throw new ForbiddenException(
              '현재 Challenge의 배지만 번역할 수 있습니다.',
            );
          }
          result = await this.generateChallengeBadgeTranslation(
            challengeId,
            institutionId,
            locale,
          );
          break;
        case 'BADGE_VERSION': {
          const context = await this.getBadgeTarget(
            { kind: 'version', id: target.contentId },
            institutionId,
          );
          if (context.challengeId !== challengeId) {
            throw new ForbiddenException(
              '현재 Challenge의 배지 버전만 번역할 수 있습니다.',
            );
          }
          result = await this.generateBadgeVersionTranslation(
            target.contentId,
            institutionId,
            locale,
          );
          break;
        }
      }

      return {
        contentType: target.contentType,
        contentId: target.contentId,
        locale,
        status: this.getBulkTranslationItemStatus(
          result.translatedCount,
          result.failedCount,
        ),
        translatedCount: result.translatedCount,
        failedCount: result.failedCount,
        message: result.message,
      };
    } catch (error) {
      /*
       * 권한 오류는 무시하고 진행하지 않는다.
       */
      if (error instanceof ForbiddenException) {
        throw error;
      }

      /*
       * 콘텐츠 원문, Google API Key,
       * QR 토큰 등의 민감한 데이터는
       * 로그에 출력하지 않는다.
       */
      this.logger.warn(
        `Bulk translation item failed: ` +
          `challengeId=${challengeId}, ` +
          `contentType=${target.contentType}, ` +
          `contentId=${target.contentId}, ` +
          `locale=${locale}`,
      );

      /*
       * 예외 발생 시 실제 저장 성공 여부와
       * 실패한 필드 수를 확정할 수 없으므로
       * ERROR 상태로 구분한다.
       */
      return {
        contentType: target.contentType,

        contentId: target.contentId,

        locale,

        status: 'ERROR',

        translatedCount: 0,

        failedCount: 0,

        message:
          '번역 요청 처리 중 오류가 발생했습니다. 저장된 번역을 다시 확인해주세요.',
      };
    }
  }

  /*
   * 전체 콘텐츠 일괄 자동 번역
   *
   * 처리 대상:
   *
   * 1. 현재 Challenge 기본정보
   * 2. 현재 Challenge에 소속된 모든 Mission
   * 3. 현재 배지 설정 및 모든 지급 배지 버전
   * 4. 영어 / 일본어 / 중국어
   *
   * 직접 번역 우선 정책과
   * 원본 해시 기반 자동 번역 갱신 정책은
   * 기존 개별 번역 함수를 통해 적용된다.
   */
  async generateAllContentTranslations(
    challengeId: number,
    institutionId: number,
  ) {
    /*
     * 1. 기관 소유권 확인
     */
    const challenge = await this.getOwnedChallenge(challengeId, institutionId);

    /*
     * 2. Challenge 운영 상태 확인
     */
    this.ensureChallengeTranslationAllowed(challenge.status);

    /*
     * 3. 동일 Challenge의 중복 일괄 번역 방지
     */
    if (this.bulkTranslationLocks.has(challengeId)) {
      throw new BadRequestException(
        '해당 Challenge의 전체 콘텐츠 자동 번역이 이미 진행 중입니다.',
      );
    }

    /*
     * 4. 자동 번역 API 설정 확인
     */
    if (!this.autoTranslationService.isConfigured()) {
      throw new BadRequestException('자동 번역 API가 설정되지 않았습니다.');
    }

    /*
     * 중복 일괄 번역 실행 잠금
     */
    this.bulkTranslationLocks.add(challengeId);

    try {
      /*
       * 5. 현재 Challenge의 모든 Mission 조회
       *
       * ACTIVE / INACTIVE를 구분하지 않는다.
       * 비활성 Mission도 나중에 재활성화될 수 있으므로
       * 번역 관리 대상에 포함한다.
       */
      const missions = await db.orm.public.Mission.where({
        challengeId,
      }).all();

      /*
       * Mission의 기존 정렬 순서 유지
       */
      missions.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

      /*
       * 6. 일괄 번역 대상 생성
       *
       * Challenge가 첫 번째 대상이다.
       * 이후 Mission을 순서대로 추가한다.
       */
      const badgeVersions = await db.orm.public.BadgeVersion.where({
        challengeId,
      }).all();
      badgeVersions.sort((a, b) => a.version - b.version || a.id - b.id);

      const targets: BulkTranslationTarget[] = [
        { contentType: 'CHALLENGE', contentId: challengeId },
        ...missions.map((mission): BulkTranslationTarget => ({
          contentType: 'MISSION',
          contentId: mission.id,
        })),
        { contentType: 'CHALLENGE_BADGE', contentId: challengeId },
        ...badgeVersions.map((version): BulkTranslationTarget => ({
          contentType: 'BADGE_VERSION',
          contentId: version.id,
        })),
      ];

      const totalTaskCount = targets.length * TRANSLATION_LOCALES.length;

      /*
       * 7. 처리 결과 및 집계 변수
       */
      const results: BulkTranslationItemResult[] = [];

      let translatedCount = 0;

      let failedCount = 0;

      let successTaskCount = 0;

      let upToDateTaskCount = 0;

      let partialTaskCount = 0;

      let failedTaskCount = 0;

      let errorTaskCount = 0;

      /*
       * 작업 도중 Challenge가 종료되거나
       * 삭제되는 경우 중단하기 위한 상태
       */
      let stopped = false;

      let stopReason: string | null = null;

      /*
       * 8. 일괄 자동 번역 실행
       *
       * 여러 외부 API 요청을 동시에 실행하지 않고
       * 콘텐츠 및 언어별로 순차적으로 처리한다.
       *
       * 이미 번역되어 있는 항목은
       * 기존 개별 번역 함수에서 제외한다.
       */
      translationLoop: for (const target of targets) {
        for (const locale of TRANSLATION_LOCALES) {
          /*
           * 작업 도중 Challenge의 운영 상태가
           * 변경되었는지 확인한다.
           */
          const latestChallenge = await db.orm.public.Challenge.first({
            id: challengeId,
          });

          if (!latestChallenge) {
            stopped = true;

            stopReason = 'Challenge가 삭제되어 일괄 번역을 중단했습니다.';

            break translationLoop;
          }

          /*
           * 기관 소유권이 변경되었다면
           * 더 이상 작업을 진행하지 않는다.
           */
          if (latestChallenge.institutionId !== institutionId) {
            throw new ForbiddenException(
              'Challenge에 대한 번역 권한이 없습니다.',
            );
          }

          /*
           * 작업 중 ENDED / ARCHIVED로
           * 변경되었다면 나머지 번역 중단
           */
          if (
            latestChallenge.status === 'ENDED' ||
            latestChallenge.status === 'ARCHIVED'
          ) {
            stopped = true;

            stopReason =
              'Challenge 운영 상태가 변경되어 일괄 번역을 중단했습니다.';

            break translationLoop;
          }

          /*
           * 단일 콘텐츠의 단일 언어 번역
           */
          const result = await this.generateBulkTranslationItem(
            target,
            challengeId,
            institutionId,
            locale,
          );

          results.push(result);

          translatedCount += result.translatedCount;

          failedCount += result.failedCount;

          /*
           * 작업 결과 유형별 집계
           */
          switch (result.status) {
            case 'SUCCESS':
              successTaskCount += 1;

              break;

            case 'UP_TO_DATE':
              upToDateTaskCount += 1;

              break;

            case 'PARTIAL':
              partialTaskCount += 1;

              break;

            case 'FAILED':
              failedTaskCount += 1;

              break;

            case 'ERROR':
              errorTaskCount += 1;

              break;
          }
        }
      }

      /*
       * 9. 최종 작업 결과 집계
       */
      const processedTaskCount = results.length;

      const unprocessedTaskCount = totalTaskCount - processedTaskCount;

      const hasFailure =
        failedCount > 0 ||
        failedTaskCount > 0 ||
        errorTaskCount > 0 ||
        unprocessedTaskCount > 0 ||
        stopped;

      /*
       * 전체 일괄 번역 결과 메시지
       */
      let message: string;

      if (stopped) {
        message = stopReason ?? '전체 콘텐츠 자동 번역이 중단되었습니다.';
      } else if (hasFailure) {
        message =
          translatedCount > 0
            ? '일부 콘텐츠의 자동 번역 및 저장이 완료되었습니다.'
            : '전체 콘텐츠 자동 번역을 완료하지 못했습니다.';
      } else if (translatedCount === 0) {
        message = '모든 콘텐츠의 번역이 최신 상태입니다.';
      } else {
        message = '전체 콘텐츠 자동 번역 및 저장이 완료되었습니다.';
      }

      /*
       * 10. 프론트엔드용 결과 반환
       */
      return {
        message,

        challengeId,

        challengeCount: 1,

        missionCount: missions.length,

        challengeBadgeCount: 1,

        badgeVersionCount: badgeVersions.length,

        contentCount: targets.length,

        languageCount: TRANSLATION_LOCALES.length,

        languages: [...TRANSLATION_LOCALES],

        totalTaskCount,

        processedTaskCount,

        unprocessedTaskCount,

        translatedCount,

        failedCount,

        successTaskCount,

        upToDateTaskCount,

        partialTaskCount,

        failedTaskCount,

        errorTaskCount,

        hasFailure,

        stopped,

        stopReason,

        results,
      };
    } finally {
      /*
       * 11. 작업 종료 후 잠금 해제
       *
       * 번역 성공, 실패, 예외 발생 여부와
       * 관계없이 반드시 잠금을 해제한다.
       */
      this.bulkTranslationLocks.delete(challengeId);
    }
  }

  /* 배지 번역: 현재 설정과 지급 버전의 저장 공간을 분리한다. */
  private readonly badgeTranslationLocks = new Set<string>();

  private async getBadgeTarget(
    target: BadgeTarget,
    institutionId: number,
    write = false,
  ) {
    if (target.kind === 'challenge') {
      const challenge = await this.getOwnedChallenge(target.id, institutionId);
      if (write) this.ensureChallengeTranslationAllowed(challenge.status);
      return {
        challengeId: challenge.id,
        version: null,
        original: {
          name: challenge.badgeName,
          description: challenge.badgeDescription,
        },
      };
    }
    const version = await db.orm.public.BadgeVersion.first({ id: target.id });
    if (!version) throw new NotFoundException('배지 버전을 찾을 수 없습니다.');
    const challenge = await this.getOwnedChallenge(
      version.challengeId,
      institutionId,
    );
    // 종료된 챌린지도 과거 배지의 표시용 번역은 관리할 수 있다.
    return {
      challengeId: challenge.id,
      version: version.version,
      original: {
        name: version.name,
        description: version.description,
      },
    };
  }

  private async findBadgeTranslation(
    target: BadgeTarget,
    locale: TranslationLocale,
  ): Promise<BadgeTranslationRecord | null | undefined> {
    const language = DB_LOCALE_MAP[locale];
    if (target.kind === 'challenge') {
      return db.orm.public.ChallengeBadgeTranslation.first({
        challengeId: target.id,
        locale: language,
      });
    }
    return db.orm.public.BadgeVersionTranslation.first({
      badgeVersionId: target.id,
      locale: language,
    });
  }

  private readBadgeField(
    record: BadgeTranslationRecord | null | undefined,
    field: BadgeTranslationField,
  ): TranslationFieldValue {
    if (!record) return this.emptyField();
    return field === 'name'
      ? {
          value: record.name,
          source: record.nameSource,
          sourceHash: record.nameSourceHash,
        }
      : {
          value: record.description,
          source: record.descriptionSource,
          sourceHash: record.descriptionSourceHash,
        };
  }

  private badgeFieldValues(
    field: BadgeTranslationField,
    value: TranslationFieldValue,
  ): Partial<BadgeTranslationValues> {
    return field === 'name'
      ? {
          name: value.value,
          nameSource: value.source,
          nameSourceHash: value.sourceHash,
        }
      : {
          description: value.value,
          descriptionSource: value.source,
          descriptionSourceHash: value.sourceHash,
        };
  }

  private serializeBadgeTranslation(
    locale: TranslationLocale,
    record: BadgeTranslationRecord | null | undefined,
  ): BadgeTranslationContent {
    return {
      locale,
      name: this.readBadgeField(record, 'name'),
      description: this.readBadgeField(record, 'description'),
    };
  }

  private async saveBadgeTranslation(
    target: BadgeTarget,
    locale: TranslationLocale,
    values: Partial<BadgeTranslationValues>,
  ): Promise<BadgeTranslationRecord> {
    const existing = await this.findBadgeTranslation(target, locale);
    const empty: BadgeTranslationValues = {
      name: null,
      nameSource: null,
      nameSourceHash: null,
      description: null,
      descriptionSource: null,
      descriptionSourceHash: null,
    };
    if (existing) {
      const updated =
        target.kind === 'challenge'
          ? await db.orm.public.ChallengeBadgeTranslation.where({
              id: existing.id,
            }).update(values)
          : await db.orm.public.BadgeVersionTranslation.where({
              id: existing.id,
            }).update(values);
      if (!updated)
        throw new NotFoundException('배지 번역을 찾을 수 없습니다.');
      return updated;
    }
    return target.kind === 'challenge'
      ? db.orm.public.ChallengeBadgeTranslation.create({
          challengeId: target.id,
          locale: DB_LOCALE_MAP[locale],
          ...empty,
          ...values,
        })
      : db.orm.public.BadgeVersionTranslation.create({
          badgeVersionId: target.id,
          locale: DB_LOCALE_MAP[locale],
          ...empty,
          ...values,
        });
  }

  private async withBadgeTranslationLock<T>(
    target: BadgeTarget,
    locale: TranslationLocale,
    action: () => Promise<T>,
  ): Promise<T> {
    const key = `${target.kind}:${target.id}:${locale}`;
    if (this.badgeTranslationLocks.has(key)) {
      throw new BadRequestException('해당 배지의 번역 작업이 진행 중입니다.');
    }
    this.badgeTranslationLocks.add(key);
    try {
      return await action();
    } finally {
      this.badgeTranslationLocks.delete(key);
    }
  }

  private async getBadgeTranslations(
    target: BadgeTarget,
    institutionId: number,
  ) {
    const context = await this.getBadgeTarget(target, institutionId);
    const translations = await Promise.all(
      TRANSLATION_LOCALES.map(async (locale) =>
        this.serializeBadgeTranslation(
          locale,
          await this.findBadgeTranslation(target, locale),
        ),
      ),
    );
    return {
      ...context,
      translations,
      autoTranslationConfigured: this.autoTranslationService.isConfigured(),
    };
  }

  async getInstitutionChallengeBadgeTranslations(
    challengeId: number,
    institutionId: number,
  ) {
    const { version, ...result } = await this.getBadgeTranslations(
      { kind: 'challenge', id: challengeId },
      institutionId,
    );
    return result;
  }

  async getInstitutionBadgeVersionTranslations(
    badgeVersionId: number,
    institutionId: number,
  ) {
    return {
      badgeVersionId,
      ...(await this.getBadgeTranslations(
        { kind: 'version', id: badgeVersionId },
        institutionId,
      )),
    };
  }

  private async saveManualBadge(
    target: BadgeTarget,
    institutionId: number,
    requestedLocale: string,
    input: BadgeManualTranslation,
  ) {
    const locale = this.ensureTranslationLocale(requestedLocale);
    return this.withBadgeTranslationLock(target, locale, async () => {
      const context = await this.getBadgeTarget(target, institutionId, true);
      const existing = await this.findBadgeTranslation(target, locale);
      const values: Partial<BadgeTranslationValues> = {};
      for (const field of BADGE_TRANSLATION_FIELDS) {
        if (input[field] === undefined) continue;
        if (
          this.normalizeText(input[field]) &&
          !this.normalizeText(context.original[field])
        ) {
          throw new BadRequestException('한국어 원본을 먼저 설정해주세요.');
        }
        Object.assign(
          values,
          this.badgeFieldValues(
            field,
            this.createManualField(
              context.original[field],
              input[field],
              this.readBadgeField(existing, field),
            ),
          ),
        );
      }
      const latest = await this.getBadgeTarget(target, institutionId, true);
      if (
        BADGE_TRANSLATION_FIELDS.some(
          (field) => latest.original[field] !== context.original[field],
        )
      ) {
        throw new BadRequestException(
          '배지 원본이 변경되었습니다. 다시 조회해주세요.',
        );
      }
      const saved = Object.keys(values).length
        ? await this.saveBadgeTranslation(target, locale, values)
        : existing;
      return {
        message: '배지 번역이 저장되었습니다.',
        challengeId: context.challengeId,
        translation: this.serializeBadgeTranslation(locale, saved),
      };
    });
  }

  async saveManualChallengeBadgeTranslation(
    challengeId: number,
    institutionId: number,
    locale: string,
    input: BadgeManualTranslation,
  ) {
    return this.saveManualBadge(
      { kind: 'challenge', id: challengeId },
      institutionId,
      locale,
      input,
    );
  }

  async saveManualBadgeVersionTranslation(
    badgeVersionId: number,
    institutionId: number,
    locale: string,
    input: BadgeManualTranslation,
  ) {
    return {
      badgeVersionId,
      ...(await this.saveManualBadge(
        { kind: 'version', id: badgeVersionId },
        institutionId,
        locale,
        input,
      )),
    };
  }

  private async generateBadge(
    target: BadgeTarget,
    institutionId: number,
    requestedLocale: string,
  ) {
    const locale = this.ensureTranslationLocale(requestedLocale);
    return this.withBadgeTranslationLock(target, locale, async () => {
      const context = await this.getBadgeTarget(target, institutionId, true);
      const existing = await this.findBadgeTranslation(target, locale);
      const pending: Array<{
        field: BadgeTranslationField;
        text: string;
        hash: string;
      }> = [];
      for (const field of BADGE_TRANSLATION_FIELDS) {
        const text = this.normalizeText(context.original[field]);
        if (
          text &&
          this.requiresAutoTranslation(
            text,
            this.readBadgeField(existing, field),
          )
        ) {
          pending.push({ field, text, hash: this.createSourceHash(text) });
        }
      }
      const result = (
        record: BadgeTranslationRecord | null | undefined,
        translatedCount: number,
        failedCount: number,
        message: string,
      ) => ({
        message,
        challengeId: context.challengeId,
        locale,
        translatedCount,
        failedCount,
        translation: record
          ? this.serializeBadgeTranslation(locale, record)
          : null,
      });
      if (!pending.length)
        return result(existing, 0, 0, '추가로 번역할 항목이 없습니다.');
      if (!this.autoTranslationService.isConfigured())
        return result(
          existing,
          0,
          pending.length,
          '자동 번역 API가 설정되지 않았습니다.',
        );
      const texts = await this.autoTranslationService.translateTexts(
        pending.map((item) => item.text),
        locale,
      );
      const latest = await this.getBadgeTarget(target, institutionId, true);
      const record = await this.findBadgeTranslation(target, locale);
      const values: Partial<BadgeTranslationValues> = {};
      let translatedCount = 0;
      let failedCount = 0;
      for (const [index, item] of pending.entries()) {
        const original = this.normalizeText(latest.original[item.field]);
        if (!original || this.createSourceHash(original) !== item.hash) {
          failedCount++;
          continue;
        }
        if (
          !this.requiresAutoTranslation(
            original,
            this.readBadgeField(record, item.field),
          )
        )
          continue;
        const value = this.normalizeText(texts[index]);
        if (!value) {
          failedCount++;
          continue;
        }
        Object.assign(
          values,
          this.badgeFieldValues(item.field, {
            value,
            source: 'AUTO',
            sourceHash: item.hash,
          }),
        );
        translatedCount++;
      }
      const saved = translatedCount
        ? await this.saveBadgeTranslation(target, locale, values)
        : record;
      return result(
        saved,
        translatedCount,
        failedCount,
        failedCount
          ? '일부 또는 전체 배지 번역에 실패했습니다.'
          : '배지 자동 번역 처리가 완료되었습니다.',
      );
    });
  }

  async generateChallengeBadgeTranslation(
    challengeId: number,
    institutionId: number,
    locale: string,
  ) {
    return this.generateBadge(
      { kind: 'challenge', id: challengeId },
      institutionId,
      locale,
    );
  }

  async generateBadgeVersionTranslation(
    badgeVersionId: number,
    institutionId: number,
    locale: string,
  ) {
    return {
      badgeVersionId,
      ...(await this.generateBadge(
        { kind: 'version', id: badgeVersionId },
        institutionId,
        locale,
      )),
    };
  }

  async generateAllChallengeBadgeTranslations(
    challengeId: number,
    institutionId: number,
  ) {
    const results = [];
    for (const locale of TRANSLATION_LOCALES)
      results.push(
        await this.generateChallengeBadgeTranslation(
          challengeId,
          institutionId,
          locale,
        ),
      );
    return {
      message: '배지 다국어 번역 처리가 완료되었습니다.',
      challengeId,
      results,
    };
  }

  async generateAllBadgeVersionTranslations(
    badgeVersionId: number,
    institutionId: number,
  ) {
    const context = await this.getBadgeTarget(
      { kind: 'version', id: badgeVersionId },
      institutionId,
      true,
    );
    const results = [];
    for (const locale of TRANSLATION_LOCALES)
      results.push(
        await this.generateBadgeVersionTranslation(
          badgeVersionId,
          institutionId,
          locale,
        ),
      );
    return {
      message: '배지 버전 다국어 번역 처리가 완료되었습니다.',
      challengeId: context.challengeId,
      badgeVersionId,
      results,
    };
  }

  private async localizeBadge(
    target: BadgeTarget,
    original: BadgeOriginalContent,
    requestedLocale: unknown,
  ): Promise<LocalizedBadgeContent> {
    const locale = normalizeContentLocale(requestedLocale);
    const record =
      locale === 'ko' ? null : await this.findBadgeTranslation(target, locale);
    const name = this.resolveTranslatedValue(
      original.name,
      this.readBadgeField(record, 'name'),
    );
    const description = this.resolveTranslatedValue(
      original.description,
      this.readBadgeField(record, 'description'),
    );
    return {
      locale,
      name,
      description,
      originalName: original.name,
      originalDescription: original.description,
      hasTranslatedName:
        locale !== 'ko' &&
        this.normalizeText(name) !== this.normalizeText(original.name),
      hasTranslatedDescription:
        locale !== 'ko' &&
        this.normalizeText(description) !==
          this.normalizeText(original.description),
    };
  }

  async localizeChallengeBadge(
    challenge: ChallengeBadgeOriginalContent & { id: number },
    locale: unknown,
  ): Promise<LocalizedBadgeContent> {
    return this.localizeBadge(
      { kind: 'challenge', id: challenge.id },
      { name: challenge.badgeName, description: challenge.badgeDescription },
      locale,
    );
  }

  async localizeBadgeVersion(
    version: BadgeVersionOriginalContent & { id: number },
    locale: unknown,
  ): Promise<LocalizedBadgeContent> {
    return this.localizeBadge(
      { kind: 'version', id: version.id },
      { name: version.name, description: version.description },
      locale,
    );
  }
}
