export const CONTENT_LOCALES = ['ko', 'en', 'ja', 'zh-CN'] as const;

export type ContentLocale = (typeof CONTENT_LOCALES)[number];

export const TRANSLATION_LOCALES = ['en', 'ja', 'zh-CN'] as const;

export type TranslationLocale = (typeof TRANSLATION_LOCALES)[number];

export type DbTranslationLocale = 'EN' | 'JA' | 'ZH_CN';

export type TranslationSource = 'MANUAL' | 'AUTO';

export const DB_LOCALE_MAP: Record<TranslationLocale, DbTranslationLocale> = {
  en: 'EN',
  ja: 'JA',
  'zh-CN': 'ZH_CN',
};

export const API_LOCALE_MAP: Record<DbTranslationLocale, TranslationLocale> = {
  EN: 'en',
  JA: 'ja',
  ZH_CN: 'zh-CN',
};

/*
 * Challenge 번역 대상 필드
 */
export const CHALLENGE_TRANSLATION_FIELDS = [
  'title',
  'description',
  'region',
] as const;

export type ChallengeTranslationField =
  (typeof CHALLENGE_TRANSLATION_FIELDS)[number];

/*
 * Mission 번역 대상 필드
 */
export const MISSION_TRANSLATION_FIELDS = [
  'title',
  'description',
  'address',
  'qrLocationNote',
] as const;

export type MissionTranslationField =
  (typeof MISSION_TRANSLATION_FIELDS)[number];

/*
 * 완료 배지 번역 대상 필드
 *
 * 기관의 현재 배지 설정과 실제 지급된
 * BadgeVersion에서 공통으로 사용한다.
 *
 * 배지 이미지, 형태, 색상, 난이도,
 * 이미지 크기 및 위치는 번역하지 않는다.
 */
export const BADGE_TRANSLATION_FIELDS = ['name', 'description'] as const;

export type BadgeTranslationField = (typeof BADGE_TRANSLATION_FIELDS)[number];

/*
 * 개별 번역 항목
 *
 * value:
 *   저장된 번역 내용
 *
 * source:
 *   MANUAL -> 기관 직접 번역
 *   AUTO   -> 시스템 자동 번역
 *
 * sourceHash:
 *   번역 당시 한국어 원본 콘텐츠의 SHA-256 해시
 */
export type TranslationFieldValue = {
  value: string | null;
  source: TranslationSource | null;
  sourceHash: string | null;
};

/*
 * Challenge 한국어 원본
 */
export type ChallengeOriginalContent = {
  title: string;
  description: string | null;
  region: string | null;
};

/*
 * Mission 한국어 원본
 */
export type MissionOriginalContent = {
  title: string;
  description: string | null;
  address: string | null;
  qrLocationNote: string | null;
};

/*
 * 기관이 현재 설정 중인 완료 배지의 한국어 원본
 *
 * Challenge.badgeName
 * Challenge.badgeDescription
 *
 * 아직 배지를 설정하지 않은 Challenge가
 * 존재할 수 있으므로 nullable로 처리한다.
 */
export type ChallengeBadgeOriginalContent = {
  badgeName: string | null;
  badgeDescription: string | null;
};

/*
 * 실제 지급된 BadgeVersion의 한국어 원본
 *
 * BadgeVersion.name
 * BadgeVersion.description
 *
 * 지급 당시의 원본을 사용한다.
 * 현재 Challenge의 배지 원본으로 대체하지 않는다.
 */
export type BadgeVersionOriginalContent = {
  name: string;
  description: string | null;
};

/*
 * 배지 번역 처리에 사용하는 공통 원본 형식
 *
 * Challenge의 badgeName / badgeDescription과
 * BadgeVersion의 name / description을
 * 공통 번역 로직에서 처리하기 위해 사용한다.
 */
export type BadgeOriginalContent = {
  name: string | null;
  description: string | null;
};

/*
 * 기관이 직접 입력하는 Challenge 번역
 *
 * undefined:
 *   기존 번역 유지
 *
 * null 또는 빈 문자열:
 *   해당 번역 제거
 *
 * 문자열:
 *   MANUAL 번역으로 저장
 */
export type ChallengeManualTranslation = {
  title?: string | null;
  description?: string | null;
  region?: string | null;
};

/*
 * 기관이 직접 입력하는 Mission 번역
 */
export type MissionManualTranslation = {
  title?: string | null;
  description?: string | null;
  address?: string | null;
  qrLocationNote?: string | null;
};

/*
 * 기관이 직접 입력하는 배지 번역
 *
 * 현재 기관 배지 설정 및 버전별 번역에서
 * 공통 입력 형식으로 사용한다.
 *
 * undefined:
 *   기존 번역 유지
 *
 * null 또는 빈 문자열:
 *   해당 번역 제거
 *
 * 문자열:
 *   MANUAL 번역으로 저장
 *
 * 실제 권한 및 수정 가능 여부는
 * Backend 서비스에서 별도로 검사한다.
 */
export type BadgeManualTranslation = {
  name?: string | null;
  description?: string | null;
};

/*
 * Challenge 언어별 번역 응답
 */
export type ChallengeTranslationContent = {
  locale: TranslationLocale;

  title: TranslationFieldValue;

  description: TranslationFieldValue;

  region: TranslationFieldValue;
};

/*
 * Mission 언어별 번역 응답
 */
export type MissionTranslationContent = {
  locale: TranslationLocale;

  title: TranslationFieldValue;

  description: TranslationFieldValue;

  address: TranslationFieldValue;

  qrLocationNote: TranslationFieldValue;
};

/*
 * 배지 언어별 번역 응답
 *
 * 현재 배지 설정 번역과 지급된 배지 버전 번역은
 * 동일한 필드 구조를 사용한다.
 */
export type BadgeTranslationContent = {
  locale: TranslationLocale;

  name: TranslationFieldValue;

  description: TranslationFieldValue;
};

/*
 * 기관의 현재 완료 배지 번역 관리 응답
 *
 * ChallengeBadgeTranslation을 조회하여 반환한다.
 *
 * 아직 배지가 설정되지 않았다면
 * original의 name / description은 null일 수 있다.
 */
export type ChallengeBadgeTranslationsResponse = {
  challengeId: number;

  original: BadgeOriginalContent;

  translations: BadgeTranslationContent[];

  autoTranslationConfigured: boolean;
};

/*
 * 실제 지급된 배지 버전별 번역 관리 응답
 *
 * BadgeVersionTranslation을 조회하여 반환한다.
 *
 * 현재 Challenge 배지 설정이 아닌
 * 해당 BadgeVersion의 원본을 사용한다.
 */
export type BadgeVersionTranslationsResponse = {
  challengeId: number;

  badgeVersionId: number;

  version: number;

  original: BadgeVersionOriginalContent;

  translations: BadgeTranslationContent[];

  autoTranslationConfigured: boolean;
};

/*
 * 기관의 현재 배지 설정 직접 번역 저장 결과
 */
export type ChallengeBadgeManualTranslationResult = {
  message: string;

  challengeId: number;

  translation: BadgeTranslationContent;
};

/*
 * 실제 배지 버전의 직접 번역 저장 결과
 *
 * 번역 레코드만 수정한다.
 *
 * BadgeVersion 자체의 원본 이름, 설명,
 * 디자인 및 지급 이력은 변경하지 않는다.
 */
export type BadgeVersionManualTranslationResult = {
  message: string;

  challengeId: number;

  badgeVersionId: number;

  translation: BadgeTranslationContent;
};

/*
 * 기관의 현재 배지 설정 자동 번역 결과
 */
export type ChallengeBadgeAutoTranslationResult = {
  message: string;

  challengeId: number;

  locale: TranslationLocale;

  translatedCount: number;

  failedCount: number;

  translation: BadgeTranslationContent | null;
};

/*
 * 실제 지급 배지 버전 자동 번역 결과
 */
export type BadgeVersionAutoTranslationResult = {
  message: string;

  challengeId: number;

  badgeVersionId: number;

  locale: TranslationLocale;

  translatedCount: number;

  failedCount: number;

  translation: BadgeTranslationContent | null;
};

/*
 * 기관의 현재 배지 설정 전체 언어 자동 번역 결과
 */
export type ChallengeBadgeAllTranslationsResult = {
  message: string;

  challengeId: number;

  results: ChallengeBadgeAutoTranslationResult[];
};

/*
 * 실제 지급 배지 버전 전체 언어 자동 번역 결과
 */
export type BadgeVersionAllTranslationsResult = {
  message: string;

  challengeId: number;

  badgeVersionId: number;

  results: BadgeVersionAutoTranslationResult[];
};

/*
 * 배지 이름 및 설명의 다국어 표시 결과
 *
 * name:
 *   현재 선택한 언어로 표시할 배지 이름
 *
 * description:
 *   현재 선택한 언어로 표시할 배지 설명
 *
 * originalName:
 *   한국어 원본 배지 이름
 *
 * originalDescription:
 *   한국어 원본 배지 설명
 *
 * hasTranslatedName:
 *   실제로 표시되는 이름이 한국어 원본과 다른지 여부
 *
 * hasTranslatedDescription:
 *   실제로 표시되는 설명이 한국어 원본과 다른지 여부
 *
 * 외국어를 선택하고 실제 번역된 이름이 있을 때만
 * 번역 이름 아래에 한국어 원본 이름을 표시한다.
 */
export type LocalizedBadgeContent = {
  locale: ContentLocale;

  name: string | null;

  description: string | null;

  originalName: string | null;

  originalDescription: string | null;

  hasTranslatedName: boolean;

  hasTranslatedDescription: boolean;
};

/*
 * 지원하는 전체 콘텐츠 언어 확인
 */
export function isContentLocale(value: unknown): value is ContentLocale {
  return (
    typeof value === 'string' &&
    CONTENT_LOCALES.includes(value as ContentLocale)
  );
}

/*
 * 한국어를 제외한 번역 대상 언어 확인
 */
export function isTranslationLocale(
  value: unknown,
): value is TranslationLocale {
  return (
    typeof value === 'string' &&
    TRANSLATION_LOCALES.includes(value as TranslationLocale)
  );
}

/*
 * 입력 언어 코드를 서비스에서 사용하는
 * 표준 언어 코드로 정규화한다.
 *
 * 지원하지 않는 언어는 한국어 원본으로 처리한다.
 */
export function normalizeContentLocale(value: unknown): ContentLocale {
  if (typeof value !== 'string') {
    return 'ko';
  }

  const normalized = value.trim().toLowerCase();

  switch (normalized) {
    case 'ko':
    case 'ko-kr':
      return 'ko';

    case 'en':
    case 'en-us':
    case 'en-gb':
      return 'en';

    case 'ja':
    case 'ja-jp':
      return 'ja';

    case 'zh':
    case 'zh-cn':
    case 'zh-hans':
      return 'zh-CN';

    default:
      return 'ko';
  }
}
