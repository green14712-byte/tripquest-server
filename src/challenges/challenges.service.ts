import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';

import { createHash } from 'crypto';

import { db } from '../prisma/db';

import {
  createBadgeCenterImageSignedUrl,
  createChallengeCoverSignedUrl,
  createMissionPhotoSignedUrl,
  deleteBadgeCenterImage,
  deleteChallengeCover,
  type BadgeCenterImageUploadFile,
  type ChallengeCoverUploadFile,
  uploadBadgeCenterImage,
  uploadChallengeCover,
  validateBadgeCenterImageFile,
  validateChallengeCoverFile,
} from '../storage/supabase-storage';

import { createApiError } from '../common/errors/api-error';

import { ErrorCode } from '../common/errors/error-codes';

import {
  getChallengeOperatingState,
  isChallengeOpen,
} from './challenge-operation-time';

import { ContentTranslationsService } from '../content-translations/content-translations.service';

import {
  TRANSLATION_LOCALES,
  DB_LOCALE_MAP,
  type TranslationSource,
  type TranslationFieldValue,
} from '../content-translations/content-translations.types';

import { CreateChallengeDto } from './dto/create-challenge.dto';
import { UpdateChallengeDto } from './dto/update-challenge.dto';

/*
 * 현재 기관 배지 번역에서 새로운 배지 버전으로
 * 복사할 수 있는 번역 데이터.
 */
type BadgeTranslationSnapshot = {
  name: string | null;
  nameSource: TranslationSource | null;
  nameSourceHash: string | null;

  description: string | null;
  descriptionSource: TranslationSource | null;
  descriptionSourceHash: string | null;
};

@Injectable()
export class ChallengesService {
  constructor(
    private readonly contentTranslationsService: ContentTranslationsService,
  ) {}

  /*
   * ==========================================================
   * 공통 Challenge 응답 및 검증
   * ==========================================================
   */

  /*
   * Storage 내부 key는 API 응답으로 직접 노출하지 않는다.
   *
   * Challenge 대표사진과 배지 중앙 이미지는
   * Signed URL만 클라이언트에 전달한다.
   */
  private async toChallengeResponse<
    T extends {
      coverImageKey: string | null;
      badgeCenterImageKey: string | null;
    },
  >(challenge: T) {
    const { coverImageKey, badgeCenterImageKey, ...safeChallenge } = challenge;

    let coverImageUrl: string | null = null;

    if (coverImageKey) {
      try {
        coverImageUrl = await createChallengeCoverSignedUrl(coverImageKey);
      } catch {
        coverImageUrl = null;
      }
    }

    let badgeCenterImageUrl: string | null = null;

    if (badgeCenterImageKey) {
      try {
        badgeCenterImageUrl =
          await createBadgeCenterImageSignedUrl(badgeCenterImageKey);
      } catch {
        badgeCenterImageUrl = null;
      }
    }

    return {
      ...safeChallenge,

      hasCoverImage: coverImageKey !== null,
      coverImageUrl,

      hasBadgeCenterImage: badgeCenterImageKey !== null,
      badgeCenterImageUrl,
    };
  }

  /*
   * Challenge 대표사진 검증
   */
  private validateCoverImage(file: ChallengeCoverUploadFile) {
    try {
      validateChallengeCoverFile(file);
    } catch (error) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.CHALLENGE_COVER_INVALID,
          error instanceof Error
            ? error.message
            : 'Challenge 대표사진을 확인할 수 없습니다.',
        ),
      );
    }
  }

  /*
   * Challenge 완료 배지 중앙 이미지 검증
   */
  private validateBadgeImage(file: BadgeCenterImageUploadFile) {
    try {
      validateBadgeCenterImageFile(file);
    } catch (error) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.CHALLENGE_BADGE_IMAGE_INVALID,
          error instanceof Error
            ? error.message
            : '완료 배지 이미지를 확인할 수 없습니다.',
        ),
      );
    }
  }

  /*
   * Challenge가 현재 기관 소유인지 확인한다.
   */
  private async findOwnedChallenge(challengeId: number, institutionId: number) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          'Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    if (challenge.institutionId !== institutionId) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.CHALLENGE_OWNERSHIP_REQUIRED,
          '본인 기관의 Challenge만 관리할 수 있습니다.',
        ),
      );
    }

    return challenge;
  }

  /*
   * ACTIVE Mission 수에 따라
   * 배지 형태를 자동 결정한다.
   */
  private getBadgeShape(activeMissionCount: number) {
    if (activeMissionCount <= 2) {
      return 'CIRCLE' as const;
    }

    if (activeMissionCount === 3) {
      return 'TRIANGLE' as const;
    }

    if (activeMissionCount === 4) {
      return 'DIAMOND' as const;
    }

    if (activeMissionCount === 5) {
      return 'PENTAGON' as const;
    }

    if (activeMissionCount === 6) {
      return 'HEXAGON' as const;
    }

    return 'SHIELD' as const;
  }

  /*
   * Challenge 운영 시작 / 재개 전에
   * 완료 배지 설정을 검사한다.
   */
  private validateBadgeSettings(challenge: {
    difficulty: number | null;
    badgeBorderColor: string | null;
    badgeCenterType: 'IMAGE' | 'ICON' | null;
    badgeCenterImageKey: string | null;
    badgeImageScale: number;
    badgeImagePositionX: number;
    badgeImagePositionY: number;
    badgeIcon: string | null;
    badgeName: string | null;
    badgeDescription: string | null;
  }) {
    if (
      challenge.difficulty === null ||
      !Number.isInteger(challenge.difficulty) ||
      challenge.difficulty < 1 ||
      challenge.difficulty > 5
    ) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_DIFFICULTY_INVALID,
          'Challenge 운영 전에 난이도를 1~5단계로 설정해주세요.',
        ),
      );
    }

    if (
      !challenge.badgeBorderColor ||
      !/^#[0-9A-Fa-f]{6}$/.test(challenge.badgeBorderColor)
    ) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_BORDER_COLOR_INVALID,
          'Challenge 운영 전에 완료 배지의 테두리 색상을 설정해주세요.',
        ),
      );
    }

    if (!challenge.badgeName?.trim()) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_NAME_REQUIRED,
          'Challenge 운영 전에 완료 배지 이름을 설정해주세요.',
        ),
      );
    }

    if (!challenge.badgeDescription?.trim()) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_DESCRIPTION_REQUIRED,
          'Challenge 운영 전에 완료 배지 설명을 설정해주세요.',
        ),
      );
    }

    if (!challenge.badgeCenterType) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_CENTER_TYPE_REQUIRED,
          'Challenge 운영 전에 완료 배지의 중앙 디자인을 설정해주세요.',
        ),
      );
    }

    if (
      challenge.badgeCenterType === 'IMAGE' &&
      !challenge.badgeCenterImageKey
    ) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_CENTER_IMAGE_REQUIRED,
          '이미지형 완료 배지를 사용하려면 중앙 이미지를 먼저 등록해주세요.',
        ),
      );
    }

    if (challenge.badgeCenterType === 'ICON' && !challenge.badgeIcon?.trim()) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_ICON_REQUIRED,
          '아이콘형 완료 배지를 사용하려면 중앙 아이콘을 선택해주세요.',
        ),
      );
    }

    if (
      !Number.isFinite(challenge.badgeImageScale) ||
      challenge.badgeImageScale < 40 ||
      challenge.badgeImageScale > 100
    ) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_IMAGE_SCALE_INVALID,
          '배지 이미지 크기는 40에서 100 사이로 설정해주세요.',
        ),
      );
    }

    if (
      !Number.isFinite(challenge.badgeImagePositionX) ||
      challenge.badgeImagePositionX < 0 ||
      challenge.badgeImagePositionX > 100
    ) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_IMAGE_POSITION_X_INVALID,
          '배지 이미지 가로 위치는 0에서 100 사이로 설정해주세요.',
        ),
      );
    }

    if (
      !Number.isFinite(challenge.badgeImagePositionY) ||
      challenge.badgeImagePositionY < 0 ||
      challenge.badgeImagePositionY > 100
    ) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_IMAGE_POSITION_Y_INVALID,
          '배지 이미지 세로 위치는 0에서 100 사이로 설정해주세요.',
        ),
      );
    }
  }

  /*
   * 특정 Storage 이미지가 과거 BadgeVersion에
   * 이미 사용되고 있는지 확인한다.
   *
   * 과거 BadgeVersion이 참조하고 있다면
   * 역사적인 배지 스냅샷의 일부이므로 삭제하면 안 된다.
   */
  private async isBadgeImageUsedByVersion(fileKey: string) {
    const badgeVersion = await db.orm.public.BadgeVersion.first({
      centerImageKey: fileKey,
    });

    return badgeVersion !== null;
  }

  /*
   * ==========================================================
   * 배지 번역 및 버전별 스냅샷 관리
   * ==========================================================
   */

  /*
   * 배지 원본 콘텐츠의 SHA-256 해시 생성.
   *
   * ContentTranslationsService와 동일한 방식으로
   * 공백 제거 후 UTF-8 문자열의 해시를 계산한다.
   */
  private createBadgeSourceHash(value: string): string {
    return createHash('sha256').update(value.trim(), 'utf8').digest('hex');
  }

  /*
   * 비어 있는 배지 번역 필드
   */
  private emptyBadgeTranslationField(): TranslationFieldValue {
    return {
      value: null,
      source: null,
      sourceHash: null,
    };
  }

  /*
   * 현재 기관 배지 번역을 새로운 BadgeVersion에
   * 복사할 수 있는지 검사한다.
   *
   * MANUAL / AUTO 모두 복사할 수 있지만
   * 반드시 번역 당시 원본의 해시가
   * 새 BadgeVersion 원본과 일치해야 한다.
   *
   * 원본이 달라진 과거 번역을 새로운 배지에
   * 잘못 연결하지 않기 위한 검사다.
   */
  private getMatchingBadgeTranslationField(
    original: string | null,
    value: string | null,
    source: TranslationSource | null,
    sourceHash: string | null,
  ): TranslationFieldValue {
    const originalText = original?.trim();

    const translatedText = value?.trim();

    if (!originalText || !translatedText) {
      return this.emptyBadgeTranslationField();
    }

    if (source !== 'MANUAL' && source !== 'AUTO') {
      return this.emptyBadgeTranslationField();
    }

    if (sourceHash !== this.createBadgeSourceHash(originalText)) {
      return this.emptyBadgeTranslationField();
    }

    return {
      value: translatedText,
      source,
      sourceHash,
    };
  }

  /*
   * 현재 기관 배지 번역에서
   * 새로운 배지 버전에 저장할 데이터 추출.
   *
   * 이름과 설명은 각각 독립적으로 검증한다.
   *
   * 예:
   *
   * 이름 원본이 동일하고 설명만 변경된 경우
   * -> 이름 번역만 복사
   * -> 설명 번역은 복사하지 않음
   */
  private createBadgeTranslationSnapshot(
    original: {
      name: string;
      description: string | null;
    },
    translation: BadgeTranslationSnapshot,
  ): BadgeTranslationSnapshot {
    const name = this.getMatchingBadgeTranslationField(
      original.name,
      translation.name,
      translation.nameSource,
      translation.nameSourceHash,
    );

    const description = this.getMatchingBadgeTranslationField(
      original.description,
      translation.description,
      translation.descriptionSource,
      translation.descriptionSourceHash,
    );

    return {
      name: name.value,
      nameSource: name.source,
      nameSourceHash: name.sourceHash,

      description: description.value,
      descriptionSource: description.source,
      descriptionSourceHash: description.sourceHash,
    };
  }

  /*
   * Challenge를 ACTIVE로 전환하기 직전에
   * 현재 Mission 구성 + 현재 배지 설정으로
   * BadgeVersion을 확정한다.
   *
   * 기존 버전 재사용 기준은 유지한다.
   *
   * 번역만 변경된 경우에는 새로운 BadgeVersion을
   * 생성하지 않는다.
   *
   * 새로운 버전이 생성되는 경우:
   *
   * 1. BadgeVersion 생성
   * 2. 원본이 일치하는 현재 배지 번역 복사
   * 3. Challenge.currentBadgeVersionId 연결
   *
   * 위 작업은 하나의 DB 트랜잭션에서 처리한다.
   */
  private async ensureCurrentBadgeVersion(
    challengeId: number,
    institutionId: number,
    expectedStatus: 'DRAFT' | 'PAUSED',
  ) {
    return db.transaction(async (tx) => {
      const challenge = await tx.orm.public.Challenge.first({
        id: challengeId,
      });

      if (!challenge) {
        throw new NotFoundException(
          createApiError(
            HttpStatus.NOT_FOUND,
            ErrorCode.CHALLENGE_NOT_FOUND,
            'Challenge를 찾을 수 없습니다.',
          ),
        );
      }

      if (challenge.institutionId !== institutionId) {
        throw new ForbiddenException(
          createApiError(
            HttpStatus.FORBIDDEN,
            ErrorCode.CHALLENGE_OWNERSHIP_REQUIRED,
            '본인 기관의 Challenge만 운영할 수 있습니다.',
          ),
        );
      }

      /*
       * 버전 확정 직전에 운영 상태를 다시 검사한다.
       */
      if (challenge.status !== expectedStatus) {
        throw new ConflictException(
          createApiError(
            HttpStatus.CONFLICT,
            expectedStatus === 'DRAFT'
              ? ErrorCode.CHALLENGE_ACTIVATE_DRAFT_ONLY
              : ErrorCode.CHALLENGE_RESUME_PAUSED_ONLY,
            'Challenge의 운영 상태가 변경되었습니다. 새로고침 후 다시 시도해주세요.',
          ),
        );
      }

      if (challenge.endAt && new Date() >= new Date(challenge.endAt)) {
        throw new ConflictException(
          createApiError(
            HttpStatus.CONFLICT,
            ErrorCode.CHALLENGE_OPERATION_PERIOD_EXPIRED,
            '운영 종료일시가 이미 지난 Challenge는 운영할 수 없습니다.',
          ),
        );
      }

      this.validateBadgeSettings(challenge);

      const missions = await tx.orm.public.Mission.where({
        challengeId,
      }).all();

      const activeMissionCount = missions.filter(
        (mission) => mission.status === 'ACTIVE',
      ).length;

      if (activeMissionCount === 0) {
        throw new ConflictException(
          createApiError(
            HttpStatus.CONFLICT,
            ErrorCode.CHALLENGE_ACTIVE_MISSION_REQUIRED,
            '활성화된 Mission을 하나 이상 등록해야 완료 배지를 확정할 수 있습니다.',
          ),
        );
      }

      const shape = this.getBadgeShape(activeMissionCount);

      const currentBadgeVersion =
        challenge.currentBadgeVersionId !== null
          ? await tx.orm.public.BadgeVersion.first({
              id: challenge.currentBadgeVersionId,
            })
          : null;

      /*
       * BadgeVersion에 저장할 한국어 원본.
       */
      const normalizedBadgeName = challenge.badgeName!.trim();

      const normalizedBadgeDescription = challenge.badgeDescription!.trim();

      const normalizedBadgeIcon = challenge.badgeIcon?.trim() || null;

      /*
       * 기존 배지 버전과 현재 배지 설정 비교.
       *
       * 이미지 크기 및 위치도 비교한다.
       *
       * 번역 데이터는 버전 생성 기준에 포함하지 않는다.
       */
      const currentVersionMatches =
        currentBadgeVersion !== null &&
        currentBadgeVersion.challengeId === challengeId &&
        currentBadgeVersion.missionCount === activeMissionCount &&
        currentBadgeVersion.shape === shape &&
        currentBadgeVersion.difficulty === challenge.difficulty &&
        currentBadgeVersion.borderColor === challenge.badgeBorderColor &&
        currentBadgeVersion.centerType === challenge.badgeCenterType &&
        currentBadgeVersion.centerImageKey === challenge.badgeCenterImageKey &&
        currentBadgeVersion.imageScale === challenge.badgeImageScale &&
        currentBadgeVersion.imagePositionX === challenge.badgeImagePositionX &&
        currentBadgeVersion.imagePositionY === challenge.badgeImagePositionY &&
        currentBadgeVersion.icon === normalizedBadgeIcon &&
        currentBadgeVersion.name === normalizedBadgeName &&
        currentBadgeVersion.description === normalizedBadgeDescription;

      /*
       * 기존 버전을 재사용하는 경우
       * 이미 저장된 버전별 번역을 덮어쓰지 않는다.
       *
       * 아직 번역 레코드가 없는 언어에 한하여
       * 원본이 일치하는 현재 배지 번역을 복사한다.
       *
       * 기존 레코드가 존재한다면 기관이 직접
       * 삭제하거나 수정한 번역도 그대로 보존한다.
       */
      if (currentVersionMatches) {
        for (const locale of TRANSLATION_LOCALES) {
          const dbLocale = DB_LOCALE_MAP[locale];

          const existingVersionTranslation =
            await tx.orm.public.BadgeVersionTranslation.first({
              badgeVersionId: currentBadgeVersion.id,
              locale: dbLocale,
            });

          if (existingVersionTranslation) {
            continue;
          }

          const challengeTranslation =
            await tx.orm.public.ChallengeBadgeTranslation.first({
              challengeId,
              locale: dbLocale,
            });

          if (!challengeTranslation) {
            continue;
          }

          const snapshot = this.createBadgeTranslationSnapshot(
            {
              name: currentBadgeVersion.name,
              description: currentBadgeVersion.description,
            },
            challengeTranslation,
          );

          if (!snapshot.name && !snapshot.description) {
            continue;
          }

          await tx.orm.public.BadgeVersionTranslation.create({
            badgeVersionId: currentBadgeVersion.id,
            locale: dbLocale,

            ...snapshot,
          });
        }

        /*
         * 배지 버전 확정과 Challenge 운영 시작을
         * 같은 트랜잭션에서 처리한다.
         */
        const updatedChallenge = await tx.orm.public.Challenge.where({
          id: challengeId,
        }).update({
          status: 'ACTIVE',
        });

        if (!updatedChallenge) {
          throw new NotFoundException(
            createApiError(
              HttpStatus.NOT_FOUND,
              ErrorCode.CHALLENGE_NOT_FOUND,
              '운영할 Challenge를 찾을 수 없습니다.',
            ),
          );
        }

        return {
          badgeVersion: currentBadgeVersion,
          challenge: updatedChallenge,
        };
      }

      /*
       * 새로운 배지 버전 번호 계산
       */
      const existingVersions = await tx.orm.public.BadgeVersion.where({
        challengeId,
      }).all();

      const nextVersion =
        existingVersions.reduce(
          (highest, version) => Math.max(highest, version.version),
          0,
        ) + 1;

      /*
       * 현재 배지 설정을 새로운 BadgeVersion으로
       * 보존한다.
       *
       * 기존 BadgeVersion은 변경하지 않는다.
       */
      const createdBadgeVersion = await tx.orm.public.BadgeVersion.create({
        challengeId,

        version: nextVersion,

        missionCount: activeMissionCount,

        shape,

        difficulty: challenge.difficulty!,

        borderColor: challenge.badgeBorderColor!,

        centerType: challenge.badgeCenterType!,

        centerImageKey:
          challenge.badgeCenterType === 'IMAGE'
            ? challenge.badgeCenterImageKey
            : null,

        imageScale: challenge.badgeImageScale,

        imagePositionX: challenge.badgeImagePositionX,

        imagePositionY: challenge.badgeImagePositionY,

        icon: challenge.badgeCenterType === 'ICON' ? normalizedBadgeIcon : null,

        name: normalizedBadgeName,

        description: normalizedBadgeDescription,
      });

      /*
       * 현재 기관 배지 번역을
       * 새 BadgeVersionTranslation에 복사한다.
       *
       * 현재 지원 언어:
       *
       * EN
       * JA
       * ZH_CN
       *
       * 새로운 버전의 한국어 원본과 일치하는
       * 번역 필드만 저장한다.
       */
      for (const locale of TRANSLATION_LOCALES) {
        const dbLocale = DB_LOCALE_MAP[locale];

        const challengeTranslation =
          await tx.orm.public.ChallengeBadgeTranslation.first({
            challengeId,
            locale: dbLocale,
          });

        if (!challengeTranslation) {
          continue;
        }

        const snapshot = this.createBadgeTranslationSnapshot(
          {
            name: createdBadgeVersion.name,

            description: createdBadgeVersion.description,
          },
          challengeTranslation,
        );

        /*
         * 복사할 유효한 번역이 하나도 없다면
         * 빈 레코드를 생성하지 않는다.
         */
        if (!snapshot.name && !snapshot.description) {
          continue;
        }

        await tx.orm.public.BadgeVersionTranslation.create({
          badgeVersionId: createdBadgeVersion.id,

          locale: dbLocale,

          ...snapshot,
        });
      }

      /*
       * 새로운 배지 버전 연결 및 운영 시작.
       *
       * BadgeVersion 생성과 번역 복사에 실패하면
       * 이 연결도 함께 롤백된다.
       */
      const updatedChallenge = await tx.orm.public.Challenge.where({
        id: challengeId,
      }).update({
        currentBadgeVersionId: createdBadgeVersion.id,

        status: 'ACTIVE',
      });

      if (!updatedChallenge) {
        throw new NotFoundException(
          createApiError(
            HttpStatus.NOT_FOUND,
            ErrorCode.CHALLENGE_NOT_FOUND,
            '현재 완료 배지 버전을 연결할 Challenge를 찾을 수 없습니다.',
          ),
        );
      }

      return {
        badgeVersion: createdBadgeVersion,
        challenge: updatedChallenge,
      };
    });
  }

  /*
   * 기관용 배지 버전 목록 조회.
   *
   * 이미 생성된 모든 BadgeVersion을 반환한다.
   *
   * 과거 지급 배지 관리 화면에서
   * 개별 버전의 번역을 선택할 수 있도록 사용한다.
   *
   * Storage 내부 key는 노출하지 않는다.
   */
  private async getInstitutionBadgeVersions(
    challengeId: number,
    currentBadgeVersionId: number | null,
  ) {
    const versions = await db.orm.public.BadgeVersion.where({
      challengeId,
    }).all();

    versions.sort((a, b) => b.version - a.version);

    return Promise.all(
      versions.map(async (version) => {
        const { centerImageKey, ...safeVersion } = version;

        let centerImageUrl: string | null = null;

        if (centerImageKey) {
          try {
            centerImageUrl =
              await createBadgeCenterImageSignedUrl(centerImageKey);
          } catch {
            centerImageUrl = null;
          }
        }

        return {
          ...safeVersion,

          hasCenterImage: centerImageKey !== null,

          centerImageUrl,

          isCurrent: version.id === currentBadgeVersionId,
        };
      }),
    );
  }

  /*
   * 기관의 현재 배지 설정 다국어 표시 정보.
   *
   * 한국어 원본 badgeName / badgeDescription은
   * 변경하지 않고 별도 localizedBadge로 반환한다.
   */
  private async getLocalizedInstitutionBadge(
    challenge: {
      id: number;
      badgeName: string | null;
      badgeDescription: string | null;
    },
    locale: unknown,
  ) {
    return this.contentTranslationsService.localizeChallengeBadge(
      challenge,
      locale,
    );
  }

  /*
   * 여행자에게 표시할 현재 지급 배지의 번역.
   *
   * currentBadgeVersionId가 존재하면
   * Challenge의 현재 설정이 아닌 해당 BadgeVersion을
   * 기준으로 번역한다.
   *
   * 현재 지급 버전이 없는 기존 Challenge는
   * Challenge 원본 및 설정 번역을 사용한다.
   */
  private async getLocalizedPublicBadge(
    challenge: {
      id: number;
      badgeName: string | null;
      badgeDescription: string | null;
      currentBadgeVersionId: number | null;
    },
    locale: unknown,
  ) {
    if (challenge.currentBadgeVersionId !== null) {
      const badgeVersion = await db.orm.public.BadgeVersion.first({
        id: challenge.currentBadgeVersionId,
      });

      if (badgeVersion && badgeVersion.challengeId === challenge.id) {
        return this.contentTranslationsService.localizeBadgeVersion(
          badgeVersion,
          locale,
        );
      }
    }

    return this.contentTranslationsService.localizeChallengeBadge(
      challenge,
      locale,
    );
  }

  /*
   * ==========================================================
   * Challenge 생성 및 기관 조회
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * Challenge 생성
   */
  async create(
    institutionId: number,
    dto: CreateChallengeDto,
    coverImage?: ChallengeCoverUploadFile,
  ) {
    /*
     * 운영기간 검사
     */
    if (
      dto.startAt &&
      dto.endAt &&
      new Date(dto.startAt) >= new Date(dto.endAt)
    ) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.CHALLENGE_INVALID_PERIOD,
          '종료일시는 시작일시보다 이후여야 합니다.',
        ),
      );
    }

    const title = dto.title.trim();

    if (title.length < 2) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.CHALLENGE_TITLE_TOO_SHORT,
          'Challenge 제목은 최소 2자 이상이어야 합니다.',
        ),
      );
    }

    if (coverImage) {
      this.validateCoverImage(coverImage);
    }

    /*
     * 최초 Challenge는 DRAFT 상태로 생성한다.
     */
    const challenge = await db.orm.public.Challenge.create({
      title,

      description: dto.description?.trim() || null,

      region: dto.region?.trim() || null,

      status: 'DRAFT',

      startAt: dto.startAt || null,

      endAt: dto.endAt || null,

      coverImageKey: null,

      coverPositionX: dto.coverPositionX ?? 50,

      coverPositionY: dto.coverPositionY ?? 50,

      institutionId,
    });

    if (!coverImage) {
      return {
        message: 'Challenge가 생성되었습니다.',

        challenge: await this.toChallengeResponse(challenge),
      };
    }

    let uploadedFileKey: string | null = null;

    try {
      uploadedFileKey = await uploadChallengeCover(challenge.id, coverImage);

      const updatedChallenge = await db.orm.public.Challenge.where({
        id: challenge.id,
      }).update({
        coverImageKey: uploadedFileKey,
      });

      if (!updatedChallenge) {
        throw new Error('대표사진 정보를 저장할 Challenge를 찾을 수 없습니다.');
      }

      return {
        message: 'Challenge와 대표사진이 생성되었습니다.',

        challenge: await this.toChallengeResponse(updatedChallenge),
      };
    } catch {
      if (uploadedFileKey) {
        try {
          await deleteChallengeCover(uploadedFileKey);
        } catch {}
      }

      try {
        await db.orm.public.Challenge.where({
          id: challenge.id,
        }).delete();
      } catch {}

      throw new InternalServerErrorException(
        createApiError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          ErrorCode.CHALLENGE_COVER_UPLOAD_FAILED,
          'Challenge 대표사진 업로드 중 오류가 발생했습니다.',
        ),
      );
    }
  }

  /*
   * INSTITUTION:
   * 본인 기관 Challenge 전체 조회
   */
  async findInstitutionChallenges(institutionId: number) {
    const challenges = await db.orm.public.Challenge.where({
      institutionId,
    }).all();

    challenges.sort((a, b) => b.id - a.id);

    const responseChallenges = await Promise.all(
      challenges.map((challenge) => this.toChallengeResponse(challenge)),
    );

    return {
      challenges: responseChallenges,
    };
  }

  /*
   * INSTITUTION:
   * 본인 기관 Challenge 상세 조회
   *
   * 기존 Challenge / Mission 응답을 유지한다.
   *
   * badgeVersions:
   * 이미 생성된 배지 버전 목록.
   *
   * localizedBadge:
   * 현재 기관이 설정한 배지의 언어별 표시 정보.
   *
   * locale 미지정 시 한국어 원본을 반환한다.
   */
  async findInstitutionChallengeById(
    challengeId: number,
    institutionId: number,
    locale?: string,
  ) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          'Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    if (challenge.institutionId !== institutionId) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.CHALLENGE_OWNERSHIP_REQUIRED,
          '본인 기관의 Challenge만 조회할 수 있습니다.',
        ),
      );
    }

    const missions = await db.orm.public.Mission.where({
      challengeId,
    }).all();

    missions.sort((a, b) => a.sortOrder - b.sortOrder);

    const managementMissions = [];

    for (const mission of missions) {
      const completions = await db.orm.public.MissionCompletion.where({
        missionId: mission.id,
      }).all();

      const completionCount = completions.length;

      let photoImageUrl: string | null = null;

      if (mission.photoImageKey) {
        try {
          photoImageUrl = await createMissionPhotoSignedUrl(
            mission.photoImageKey,
          );
        } catch {
          photoImageUrl = null;
        }
      }

      managementMissions.push({
        id: mission.id,

        title: mission.title,

        description: mission.description,

        address: mission.address,

        hasPhotoImage: mission.photoImageKey !== null,

        photoImageUrl,

        photoPositionX: mission.photoPositionX,

        photoPositionY: mission.photoPositionY,

        status: mission.status,

        latitude: mission.latitude,

        longitude: mission.longitude,

        verificationRadius: mission.verificationRadius,

        verificationMode: mission.verificationMode,

        qrLocationNote: mission.qrLocationNote,

        qrActive: mission.qrActive,

        qrAvailable: mission.qrTokenHash !== null,

        sortOrder: mission.sortOrder,

        challengeId: mission.challengeId,

        completionCount,

        hasCompletion: completionCount > 0,

        createdAt: mission.createdAt,

        updatedAt: mission.updatedAt,
      });
    }

    const [responseChallenge, badgeVersions, localizedBadge] =
      await Promise.all([
        this.toChallengeResponse(challenge),

        this.getInstitutionBadgeVersions(
          challenge.id,
          challenge.currentBadgeVersionId,
        ),

        this.getLocalizedInstitutionBadge(challenge, locale),
      ]);

    return {
      challenge: {
        ...responseChallenge,

        localizedBadge,
      },

      missions: managementMissions,

      badgeVersions,
    };
  }

  /*
   * ==========================================================
   * Challenge 기본 정보 및 배지 설정 수정
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * Challenge 기본 정보 및 배지 설정 수정
   */
  async update(
    challengeId: number,
    institutionId: number,
    dto: UpdateChallengeDto,
  ) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          'Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    if (challenge.institutionId !== institutionId) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.CHALLENGE_OWNERSHIP_REQUIRED,
          '본인 기관의 Challenge만 수정할 수 있습니다.',
        ),
      );
    }

    /*
     * 종료 또는 보관 상태의 Challenge는
     * 수정할 수 없다.
     */
    if (challenge.status === 'ENDED' || challenge.status === 'ARCHIVED') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_UPDATE_LOCKED,
          '종료되거나 보관된 Challenge는 수정할 수 없습니다.',
        ),
      );
    }

    const hasTitle = dto.title !== undefined;

    const hasDescription = dto.description !== undefined;

    const hasRegion = dto.region !== undefined;

    const hasStartAt = dto.startAt !== undefined;

    const hasEndAt = dto.endAt !== undefined;

    const hasRouteMode = dto.routeMode !== undefined;

    const hasDifficulty = dto.difficulty !== undefined;

    const hasBadgeBorderColor = dto.badgeBorderColor !== undefined;

    const hasBadgeCenterType = dto.badgeCenterType !== undefined;

    const hasBadgeIcon = dto.badgeIcon !== undefined;

    const hasBadgeName = dto.badgeName !== undefined;

    const hasBadgeDescription = dto.badgeDescription !== undefined;

    const hasBadgeImageScale = dto.badgeImageScale !== undefined;

    const hasBadgeImagePositionX = dto.badgeImagePositionX !== undefined;

    const hasBadgeImagePositionY = dto.badgeImagePositionY !== undefined;

    const hasCoverPositionX = dto.coverPositionX !== undefined;

    const hasCoverPositionY = dto.coverPositionY !== undefined;

    /*
     * 수정할 필드가 하나도 없는 요청은
     * 허용하지 않는다.
     */
    if (
      !hasTitle &&
      !hasDescription &&
      !hasRegion &&
      !hasStartAt &&
      !hasEndAt &&
      !hasRouteMode &&
      !hasDifficulty &&
      !hasBadgeBorderColor &&
      !hasBadgeCenterType &&
      !hasBadgeIcon &&
      !hasBadgeName &&
      !hasBadgeDescription &&
      !hasBadgeImageScale &&
      !hasBadgeImagePositionX &&
      !hasBadgeImagePositionY &&
      !hasCoverPositionX &&
      !hasCoverPositionY
    ) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.CHALLENGE_UPDATE_FIELDS_REQUIRED,
          '수정할 정보를 하나 이상 입력해주세요.',
        ),
      );
    }

    /*
     * ACTIVE 상태에서는 운영기간 변경 금지
     */
    if (challenge.status === 'ACTIVE' && (hasStartAt || hasEndAt)) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_PERIOD_ACTIVE_LOCKED,
          '활성화된 Challenge의 운영기간은 변경할 수 없습니다. 먼저 운영을 일시 중단해주세요.',
        ),
      );
    }

    const hasBadgeSettingChange =
      hasDifficulty ||
      hasBadgeBorderColor ||
      hasBadgeCenterType ||
      hasBadgeIcon ||
      hasBadgeName ||
      hasBadgeDescription ||
      hasBadgeImageScale ||
      hasBadgeImagePositionX ||
      hasBadgeImagePositionY;

    /*
     * ACTIVE 상태에서는 완료 배지 원본 및
     * 디자인 설정 변경 금지.
     *
     * 외국어 번역은 별도의 번역 API에서 관리한다.
     */
    if (challenge.status === 'ACTIVE' && hasBadgeSettingChange) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_SETTINGS_ACTIVE_LOCKED,
          '운영 중인 Challenge의 난이도와 완료 배지 설정은 변경할 수 없습니다. 먼저 운영을 일시 중단해주세요.',
        ),
      );
    }

    let nextTitle = challenge.title;

    if (dto.title !== undefined) {
      const trimmedTitle = dto.title.trim();

      if (trimmedTitle.length < 2) {
        throw new BadRequestException(
          createApiError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.CHALLENGE_TITLE_TOO_SHORT,
            'Challenge 제목은 최소 2자 이상이어야 합니다.',
          ),
        );
      }

      nextTitle = trimmedTitle;
    }

    let nextDescription = challenge.description;

    if (dto.description !== undefined) {
      nextDescription =
        dto.description === null ? null : dto.description.trim() || null;
    }

    let nextRegion = challenge.region;

    if (dto.region !== undefined) {
      nextRegion = dto.region === null ? null : dto.region.trim() || null;
    }

    /*
     * 전달되지 않은 필드는 기존 값을 유지한다.
     */
    const nextStartAt =
      dto.startAt !== undefined ? (dto.startAt ?? null) : challenge.startAt;

    const nextEndAt =
      dto.endAt !== undefined ? (dto.endAt ?? null) : challenge.endAt;

    const nextRouteMode =
      dto.routeMode !== undefined ? dto.routeMode : challenge.routeMode;

    const nextDifficulty =
      dto.difficulty !== undefined
        ? (dto.difficulty ?? null)
        : challenge.difficulty;

    const nextBadgeBorderColor =
      dto.badgeBorderColor !== undefined
        ? dto.badgeBorderColor === null
          ? null
          : dto.badgeBorderColor.trim().toUpperCase()
        : challenge.badgeBorderColor;

    const nextBadgeCenterType =
      dto.badgeCenterType !== undefined
        ? (dto.badgeCenterType ?? null)
        : challenge.badgeCenterType;

    const nextBadgeIcon =
      dto.badgeIcon !== undefined
        ? dto.badgeIcon === null
          ? null
          : dto.badgeIcon.trim() || null
        : challenge.badgeIcon;

    const nextBadgeName =
      dto.badgeName !== undefined
        ? dto.badgeName === null
          ? null
          : dto.badgeName.trim() || null
        : challenge.badgeName;

    const nextBadgeDescription =
      dto.badgeDescription !== undefined
        ? dto.badgeDescription === null
          ? null
          : dto.badgeDescription.trim() || null
        : challenge.badgeDescription;

    const nextBadgeImageScale =
      dto.badgeImageScale !== undefined
        ? dto.badgeImageScale
        : challenge.badgeImageScale;

    const nextBadgeImagePositionX =
      dto.badgeImagePositionX !== undefined
        ? dto.badgeImagePositionX
        : challenge.badgeImagePositionX;

    const nextBadgeImagePositionY =
      dto.badgeImagePositionY !== undefined
        ? dto.badgeImagePositionY
        : challenge.badgeImagePositionY;

    const nextCoverPositionX =
      dto.coverPositionX !== undefined
        ? dto.coverPositionX
        : challenge.coverPositionX;

    const nextCoverPositionY =
      dto.coverPositionY !== undefined
        ? dto.coverPositionY
        : challenge.coverPositionY;

    /*
     * 변경 후 운영기간 검증
     */
    if (
      nextStartAt &&
      nextEndAt &&
      new Date(nextStartAt) >= new Date(nextEndAt)
    ) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.CHALLENGE_INVALID_PERIOD,
          '종료일시는 시작일시보다 이후여야 합니다.',
        ),
      );
    }

    if (
      challenge.status === 'PAUSED' &&
      nextEndAt &&
      new Date(nextEndAt) <= new Date()
    ) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.CHALLENGE_END_AT_MUST_BE_FUTURE,
          '운영 중단 상태에서 다시 운영하려면 종료일시는 현재보다 이후여야 합니다.',
        ),
      );
    }

    /*
     * Challenge의 현재 한국어 원본 및
     * 디자인 설정만 수정한다.
     *
     * 기존 BadgeVersion 및 BadgeVersionTranslation은
     * 변경하지 않는다.
     *
     * 현재 배지의 AUTO 번역은 원본 해시 비교를 통해
     * 다음 자동 번역 시 갱신할 수 있다.
     */
    const updatedChallenge = await db.orm.public.Challenge.where({
      id: challengeId,
    }).update({
      title: nextTitle,

      description: nextDescription,

      region: nextRegion,

      startAt: nextStartAt,

      endAt: nextEndAt,

      routeMode: nextRouteMode,

      difficulty: nextDifficulty,

      badgeBorderColor: nextBadgeBorderColor,

      badgeCenterType: nextBadgeCenterType,

      badgeIcon: nextBadgeIcon,

      badgeName: nextBadgeName,

      badgeDescription: nextBadgeDescription,

      badgeImageScale: nextBadgeImageScale,

      badgeImagePositionX: nextBadgeImagePositionX,

      badgeImagePositionY: nextBadgeImagePositionY,

      coverPositionX: nextCoverPositionX,

      coverPositionY: nextCoverPositionY,
    });

    if (!updatedChallenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          '수정할 Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    return {
      message: 'Challenge 기본 정보가 수정되었습니다.',

      challenge: await this.toChallengeResponse(updatedChallenge),
    };
  }

  /*
   * ==========================================================
   * Challenge 대표사진 관리
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * Challenge 대표사진 등록 또는 교체
   */
  async replaceCover(
    challengeId: number,
    institutionId: number,
    coverImage?: ChallengeCoverUploadFile,
  ) {
    if (!coverImage) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.CHALLENGE_COVER_REQUIRED,
          '등록할 대표사진을 선택해주세요.',
        ),
      );
    }

    this.validateCoverImage(coverImage);

    const challenge = await this.findOwnedChallenge(challengeId, institutionId);

    if (challenge.status === 'ENDED' || challenge.status === 'ARCHIVED') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_COVER_LOCKED,
          '종료되거나 보관된 Challenge의 대표사진은 수정할 수 없습니다.',
        ),
      );
    }

    const oldFileKey = challenge.coverImageKey;

    let newFileKey: string | null = null;

    try {
      newFileKey = await uploadChallengeCover(challenge.id, coverImage);

      const updatedChallenge = await db.orm.public.Challenge.where({
        id: challenge.id,
      }).update({
        coverImageKey: newFileKey,
      });

      if (!updatedChallenge) {
        throw new Error('대표사진을 수정할 Challenge를 찾을 수 없습니다.');
      }

      /*
       * 새 대표사진 저장 성공 후
       * 기존 대표사진 정리
       */
      if (oldFileKey && oldFileKey !== newFileKey) {
        try {
          await deleteChallengeCover(oldFileKey);
        } catch {}
      }

      return {
        message: oldFileKey
          ? 'Challenge 대표사진이 교체되었습니다.'
          : 'Challenge 대표사진이 등록되었습니다.',

        challenge: await this.toChallengeResponse(updatedChallenge),
      };
    } catch {
      if (newFileKey) {
        try {
          await deleteChallengeCover(newFileKey);
        } catch {}
      }

      throw new InternalServerErrorException(
        createApiError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          ErrorCode.CHALLENGE_COVER_SAVE_FAILED,
          'Challenge 대표사진을 저장하는 중 오류가 발생했습니다.',
        ),
      );
    }
  }

  /*
   * INSTITUTION:
   * Challenge 대표사진 삭제
   */
  async removeCover(challengeId: number, institutionId: number) {
    const challenge = await this.findOwnedChallenge(challengeId, institutionId);

    if (challenge.status === 'ENDED' || challenge.status === 'ARCHIVED') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_COVER_LOCKED,
          '종료되거나 보관된 Challenge의 대표사진은 삭제할 수 없습니다.',
        ),
      );
    }

    if (!challenge.coverImageKey) {
      return {
        message: '등록된 Challenge 대표사진이 없습니다.',

        challenge: await this.toChallengeResponse(challenge),
      };
    }

    const oldFileKey = challenge.coverImageKey;

    const updatedChallenge = await db.orm.public.Challenge.where({
      id: challenge.id,
    }).update({
      coverImageKey: null,
    });

    if (!updatedChallenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          '대표사진을 삭제할 Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    try {
      await deleteChallengeCover(oldFileKey);
    } catch {}

    return {
      message: 'Challenge 대표사진이 삭제되었습니다.',

      challenge: await this.toChallengeResponse(updatedChallenge),
    };
  }

  /*
   * ==========================================================
   * 완료 배지 중앙 이미지 관리
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * 완료 배지 중앙 이미지 등록 또는 교체
   *
   * 배지 이미지는 BadgeVersion에 포함되는
   * 역사적인 디자인 자료이므로
   * 과거 버전에서 사용 중인 이미지는
   * 새 이미지로 교체하더라도 Storage에서
   * 삭제하지 않는다.
   *
   * ACTIVE 상태에서는 배지 구성을
   * 변경할 수 없다.
   */
  async replaceBadgeCenterImage(
    challengeId: number,
    institutionId: number,
    badgeImage?: BadgeCenterImageUploadFile,
  ) {
    if (!badgeImage) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.CHALLENGE_BADGE_IMAGE_REQUIRED,
          '등록할 완료 배지 이미지를 선택해주세요.',
        ),
      );
    }

    this.validateBadgeImage(badgeImage);

    const challenge = await this.findOwnedChallenge(challengeId, institutionId);

    if (challenge.status === 'ACTIVE') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_IMAGE_ACTIVE_LOCKED,
          '운영 중인 Challenge의 완료 배지 이미지는 변경할 수 없습니다. 먼저 운영을 일시 중단해주세요.',
        ),
      );
    }

    if (challenge.status === 'ENDED' || challenge.status === 'ARCHIVED') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_CLOSED_LOCKED,
          '종료되거나 보관된 Challenge의 완료 배지는 수정할 수 없습니다.',
        ),
      );
    }

    const oldFileKey = challenge.badgeCenterImageKey;

    let newFileKey: string | null = null;

    try {
      newFileKey = await uploadBadgeCenterImage(challenge.id, badgeImage);

      const updatedChallenge = await db.orm.public.Challenge.where({
        id: challenge.id,
      }).update({
        badgeCenterImageKey: newFileKey,
      });

      if (!updatedChallenge) {
        throw new Error(
          '완료 배지 이미지를 저장할 Challenge를 찾을 수 없습니다.',
        );
      }

      /*
       * 기존 이미지가 있는 경우
       * 과거 BadgeVersion이 사용하고 있는지 검사한다.
       */
      if (oldFileKey && oldFileKey !== newFileKey) {
        const usedByVersion = await this.isBadgeImageUsedByVersion(oldFileKey);

        /*
         * 과거 버전이 사용하지 않는 이미지일 때만
         * Storage에서 실제 삭제한다.
         */
        if (!usedByVersion) {
          try {
            await deleteBadgeCenterImage(oldFileKey);
          } catch {}
        }
      }

      return {
        message: oldFileKey
          ? '완료 배지 이미지가 교체되었습니다.'
          : '완료 배지 이미지가 등록되었습니다.',

        challenge: await this.toChallengeResponse(updatedChallenge),
      };
    } catch (error) {
      /*
       * 기존 Storage 정리 로직 유지
       */
      if (newFileKey) {
        try {
          await deleteBadgeCenterImage(newFileKey);
        } catch {}
      }

      /*
       * 기존 HTTP 예외는 그대로 전달한다.
       */
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        createApiError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          ErrorCode.CHALLENGE_BADGE_IMAGE_SAVE_FAILED,
          '완료 배지 이미지를 저장하는 중 오류가 발생했습니다.',
        ),
      );
    }
  }

  /*
   * INSTITUTION:
   * 현재 Challenge의 완료 배지 중앙 이미지
   * 연결 제거
   *
   * 과거 BadgeVersion이 해당 이미지를 사용 중이면
   * DB의 현재 Challenge 연결만 제거하고
   * Storage 파일 자체는 보존한다.
   */
  async removeBadgeCenterImage(challengeId: number, institutionId: number) {
    const challenge = await this.findOwnedChallenge(challengeId, institutionId);

    if (challenge.status === 'ACTIVE') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_IMAGE_ACTIVE_LOCKED,
          '운영 중인 Challenge의 완료 배지 이미지는 삭제할 수 없습니다. 먼저 운영을 일시 중단해주세요.',
        ),
      );
    }

    if (challenge.status === 'ENDED' || challenge.status === 'ARCHIVED') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_BADGE_CLOSED_LOCKED,
          '종료되거나 보관된 Challenge의 완료 배지는 수정할 수 없습니다.',
        ),
      );
    }

    if (!challenge.badgeCenterImageKey) {
      return {
        message: '등록된 완료 배지 이미지가 없습니다.',

        challenge: await this.toChallengeResponse(challenge),
      };
    }

    const oldFileKey = challenge.badgeCenterImageKey;

    /*
     * 현재 Challenge의 이미지 연결만 우선 제거한다.
     */
    const updatedChallenge = await db.orm.public.Challenge.where({
      id: challenge.id,
    }).update({
      badgeCenterImageKey: null,
    });

    if (!updatedChallenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          '완료 배지 이미지를 삭제할 Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    /*
     * 과거 BadgeVersion에서 사용 중인지 확인한다.
     */
    const usedByVersion = await this.isBadgeImageUsedByVersion(oldFileKey);

    if (!usedByVersion) {
      try {
        await deleteBadgeCenterImage(oldFileKey);
      } catch {}
    }

    return {
      message: usedByVersion
        ? '현재 완료 배지 이미지 연결이 제거되었습니다. 과거 배지 버전에서 사용 중인 원본 이미지는 보존됩니다.'
        : '완료 배지 이미지가 삭제되었습니다.',

      challenge: await this.toChallengeResponse(updatedChallenge),
    };
  }

  /*
   * ==========================================================
   * Challenge 후기 통계
   * ==========================================================
   */

  /*
   * 공개 Challenge에 표시할 실제 후기 통계.
   *
   * 별점은 저장된 ChallengeReview를 기준으로
   * 계산한다.
   */
  private async getReviewSummary(challengeId: number) {
    const reviews = await db.orm.public.ChallengeReview.where({
      challengeId,
    }).all();

    const reviewCount = reviews.length;

    const totalRating = reviews.reduce((sum, review) => sum + review.rating, 0);

    return {
      averageRating:
        reviewCount > 0 ? Number((totalRating / reviewCount).toFixed(1)) : 0,

      reviewCount,
    };
  }

  /*
   * ==========================================================
   * 여행자용 Challenge 공개 조회
   * ==========================================================
   */

  /*
   * PUBLIC:
   * 현재 실제 운영 중인 Challenge 목록
   */
  async findActive() {
    const activeChallenges = await db.orm.public.Challenge.where({
      status: 'ACTIVE',
    }).all();

    const now = new Date();

    const visibleChallenges = activeChallenges.filter((challenge) =>
      isChallengeOpen(challenge, now),
    );

    const challenges = await Promise.all(
      visibleChallenges.map(async (challenge) => {
        const [responseChallenge, reviewSummary] = await Promise.all([
          this.toChallengeResponse(challenge),

          this.getReviewSummary(challenge.id),
        ]);

        return {
          ...responseChallenge,

          ...reviewSummary,
        };
      }),
    );

    return {
      challenges,
    };
  }

  /*
   * PUBLIC:
   * 현재 실제 운영 중인 Challenge 상세 조회
   *
   * localizedBadge는 현재 지급 중인
   * BadgeVersion의 번역을 사용한다.
   *
   * 기존 badgeName / badgeDescription은
   * 한국어 원본 그대로 유지한다.
   */
  async findActiveById(challengeId: number, locale?: string) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    /*
     * 존재하지 않거나 현재 이용할 수 없는 Challenge는
     * 기존과 동일하게 404 응답으로 처리한다.
     */
    if (!challenge || !isChallengeOpen(challenge)) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_AVAILABLE,
          '현재 이용 가능한 Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    const missions = await db.orm.public.Mission.where({
      challengeId,
    }).all();

    const activeMissions = missions
      .filter((mission) => mission.status === 'ACTIVE')
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const publicMissions = await Promise.all(
      activeMissions.map(async (mission) => {
        let photoImageUrl: string | null = null;

        if (mission.photoImageKey) {
          try {
            photoImageUrl = await createMissionPhotoSignedUrl(
              mission.photoImageKey,
            );
          } catch {
            photoImageUrl = null;
          }
        }

        return {
          id: mission.id,

          title: mission.title,

          description: mission.description,

          address: mission.address,

          hasPhotoImage: mission.photoImageKey !== null,

          photoImageUrl,

          photoPositionX: mission.photoPositionX,

          photoPositionY: mission.photoPositionY,

          status: mission.status,

          latitude: mission.latitude,

          longitude: mission.longitude,

          verificationRadius: mission.verificationRadius,

          verificationMode: mission.verificationMode,

          qrLocationNote: mission.qrLocationNote,

          qrActive: mission.qrActive,

          qrAvailable: mission.qrActive && mission.qrTokenHash !== null,

          sortOrder: mission.sortOrder,

          challengeId: mission.challengeId,

          createdAt: mission.createdAt,

          updatedAt: mission.updatedAt,
        };
      }),
    );

    const [responseChallenge, reviewSummary, localizedBadge] =
      await Promise.all([
        this.toChallengeResponse(challenge),

        this.getReviewSummary(challengeId),

        this.getLocalizedPublicBadge(challenge, locale),
      ]);

    return {
      challenge: {
        ...responseChallenge,

        ...reviewSummary,

        localizedBadge,
      },

      missions: publicMissions,
    };
  }

  /*
   * ==========================================================
   * 여행자 Challenge 진행률
   * ==========================================================
   */

  /*
   * USER:
   * 특정 Challenge의 본인 진행률 조회
   *
   * completedAt이 존재하면
   * 현재 Mission 구성이 달라졌더라도
   * Challenge 완료 상태는 영구 유지한다.
   */
  async findProgress(userId: number, challengeId: number) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          'Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    const participation = await db.orm.public.ChallengeParticipation.first({
      userId,

      challengeId,
    });

    const missions = await db.orm.public.Mission.where({
      challengeId,
    }).all();

    const activeMissions = missions.filter(
      (mission) => mission.status === 'ACTIVE',
    );

    const totalMissionCount = activeMissions.length;

    /*
     * 아직 Challenge에 참여하지 않은 경우
     */
    if (!participation) {
      return {
        challengeId,

        joined: false,

        joinedAt: null,

        completedAt: null,

        totalMissionCount,

        completedMissionCount: 0,

        progressPercent: 0,

        completed: false,

        completedMissionIds: [],
      };
    }

    const userCompletions = await db.orm.public.MissionCompletion.where({
      userId,
    }).all();

    const activeMissionIds = new Set(
      activeMissions.map((mission) => mission.id),
    );

    const challengeCompletions = userCompletions.filter((completion) =>
      activeMissionIds.has(completion.missionId),
    );

    const completedMissionCount = challengeCompletions.length;

    const progressPercent =
      totalMissionCount === 0
        ? 0
        : Math.round((completedMissionCount / totalMissionCount) * 100);

    const currentMissionSetCompleted =
      totalMissionCount > 0 && completedMissionCount === totalMissionCount;

    /*
     * 기존 완료 기록은 Mission 구성이
     * 변경되어도 유지한다.
     */
    const completed =
      participation.completedAt !== null || currentMissionSetCompleted;

    return {
      challengeId,

      joined: true,

      joinedAt: participation.joinedAt,

      completedAt: participation.completedAt,

      totalMissionCount,

      completedMissionCount,

      progressPercent,

      completed,

      completedMissionIds: challengeCompletions.map(
        (completion) => completion.missionId,
      ),
    };
  }

  /*
   * ==========================================================
   * Challenge 운영 상태 관리
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * 최초 운영 활성화
   *
   * BadgeVersion 및 버전별 번역을 확정하고
   * ACTIVE로 전환한다.
   *
   * 배지 버전 생성, 번역 복사, 운영 상태 변경은
   * ensureCurrentBadgeVersion의 트랜잭션에서
   * 함께 처리한다.
   */
  async activate(challengeId: number, institutionId: number) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          'Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    if (challenge.institutionId !== institutionId) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.CHALLENGE_OWNERSHIP_REQUIRED,
          '본인 기관의 Challenge만 운영할 수 있습니다.',
        ),
      );
    }

    /*
     * 최초 활성화는 DRAFT 상태에서만 가능하다.
     */
    if (challenge.status !== 'DRAFT') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_ACTIVATE_DRAFT_ONLY,
          '운영 준비 중인 DRAFT Challenge만 최초 운영을 활성화할 수 있습니다.',
        ),
      );
    }

    const activeMission = await db.orm.public.Mission.first({
      challengeId,

      status: 'ACTIVE',
    });

    if (!activeMission) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_ACTIVE_MISSION_REQUIRED,
          '활성화된 Mission을 하나 이상 등록해야 Challenge 운영을 활성화할 수 있습니다.',
        ),
      );
    }

    const now = new Date();

    if (challenge.endAt && now >= new Date(challenge.endAt)) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_OPERATION_PERIOD_EXPIRED,
          '운영 종료일시가 이미 지난 Challenge는 운영을 활성화할 수 없습니다.',
        ),
      );
    }

    /*
     * 현재 완료 배지 버전 확정 및 번역 복사.
     *
     * ACTIVE 상태 변경도 동일한
     * 트랜잭션에서 처리한다.
     */
    const result = await this.ensureCurrentBadgeVersion(
      challengeId,
      institutionId,
      'DRAFT',
    );

    const updatedChallenge = result.challenge;

    const operatingState = getChallengeOperatingState(updatedChallenge);

    return {
      message:
        operatingState === 'UPCOMING'
          ? 'Challenge 운영 예약이 활성화되었습니다. 설정된 시작일시가 되면 여행자에게 자동으로 공개됩니다.'
          : 'Challenge 운영이 시작되었습니다.',

      challenge: await this.toChallengeResponse(updatedChallenge),
    };
  }

  /*
   * INSTITUTION:
   * 운영 일시 중단
   */
  async pause(challengeId: number, institutionId: number) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          'Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    if (challenge.institutionId !== institutionId) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.CHALLENGE_OWNERSHIP_REQUIRED,
          '본인 기관의 Challenge만 운영을 중단할 수 있습니다.',
        ),
      );
    }

    /*
     * ACTIVE 상태인 Challenge만
     * 일시 중단할 수 있다.
     */
    if (challenge.status !== 'ACTIVE') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_PAUSE_ACTIVE_ONLY,
          '활성화된 Challenge만 운영을 일시 중단할 수 있습니다.',
        ),
      );
    }

    const updatedChallenge = await db.orm.public.Challenge.where({
      id: challengeId,
    }).update({
      status: 'PAUSED',
    });

    if (!updatedChallenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          '운영을 중단할 Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    return {
      message: 'Challenge 운영을 일시 중단했습니다.',

      challenge: await this.toChallengeResponse(updatedChallenge),
    };
  }

  /*
   * INSTITUTION:
   * 운영 재활성화
   *
   * PAUSED 상태에서 변경된 Mission과
   * 배지 설정을 기준으로 새 BadgeVersion
   * 필요 여부를 판단한다.
   *
   * 기존 설정과 동일한 경우:
   * 기존 BadgeVersion 및 번역 재사용.
   *
   * 기존 설정과 다른 경우:
   * 새 BadgeVersion 생성 및 일치하는 번역 복사.
   */
  async resume(challengeId: number, institutionId: number) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          'Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    if (challenge.institutionId !== institutionId) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.CHALLENGE_OWNERSHIP_REQUIRED,
          '본인 기관의 Challenge만 다시 운영할 수 있습니다.',
        ),
      );
    }

    /*
     * PAUSED 상태의 Challenge만
     * 다시 운영할 수 있다.
     */
    if (challenge.status !== 'PAUSED') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_RESUME_PAUSED_ONLY,
          '운영 중단 상태인 Challenge만 다시 활성화할 수 있습니다.',
        ),
      );
    }

    const activeMission = await db.orm.public.Mission.first({
      challengeId,

      status: 'ACTIVE',
    });

    if (!activeMission) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_ACTIVE_MISSION_REQUIRED,
          '활성화된 Mission을 하나 이상 등록해야 Challenge 운영을 재개할 수 있습니다.',
        ),
      );
    }

    const now = new Date();

    if (challenge.endAt && now >= new Date(challenge.endAt)) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_OPERATION_PERIOD_EXPIRED,
          '운영 종료일시가 이미 지난 Challenge는 다시 운영할 수 없습니다.',
        ),
      );
    }

    /*
     * 배지 버전 재사용 / 생성 및 번역 복사.
     *
     * 기존 BadgeVersion과 UserBadge는
     * 수정하지 않는다.
     */
    const result = await this.ensureCurrentBadgeVersion(
      challengeId,
      institutionId,
      'PAUSED',
    );

    const updatedChallenge = result.challenge;

    const operatingState = getChallengeOperatingState(updatedChallenge);

    return {
      message:
        operatingState === 'UPCOMING'
          ? 'Challenge 운영 예약이 다시 활성화되었습니다. 설정된 시작일시가 되면 여행자에게 자동으로 공개됩니다.'
          : 'Challenge 운영이 다시 시작되었습니다.',

      challenge: await this.toChallengeResponse(updatedChallenge),
    };
  }

  /*
   * INSTITUTION:
   * Challenge 최종 종료
   */
  async end(challengeId: number, institutionId: number) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          'Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    if (challenge.institutionId !== institutionId) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.CHALLENGE_OWNERSHIP_REQUIRED,
          '본인 기관의 Challenge만 종료할 수 있습니다.',
        ),
      );
    }

    /*
     * ACTIVE 또는 PAUSED 상태에서만
     * 최종 종료 가능
     */
    if (challenge.status !== 'ACTIVE' && challenge.status !== 'PAUSED') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_END_STATE_INVALID,
          '활성화되었거나 운영 중단 상태인 Challenge만 최종 종료할 수 있습니다.',
        ),
      );
    }

    const updatedChallenge = await db.orm.public.Challenge.where({
      id: challengeId,
    }).update({
      status: 'ENDED',
    });

    if (!updatedChallenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          '종료할 Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    /*
     * Challenge 참여 기록
     * Mission 완료 기록
     * 기존 BadgeVersion
     * BadgeVersionTranslation
     * UserBadge
     *
     * 모두 보존한다.
     */
    return {
      message: 'Challenge 운영을 최종 종료했습니다.',

      challenge: await this.toChallengeResponse(updatedChallenge),
    };
  }

  /*
   * ==========================================================
   * Challenge 삭제
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * DRAFT Challenge 삭제
   */
  async remove(challengeId: number, institutionId: number) {
    const challenge = await db.orm.public.Challenge.first({
      id: challengeId,
    });

    if (!challenge) {
      throw new NotFoundException(
        createApiError(
          HttpStatus.NOT_FOUND,
          ErrorCode.CHALLENGE_NOT_FOUND,
          'Challenge를 찾을 수 없습니다.',
        ),
      );
    }

    if (challenge.institutionId !== institutionId) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.CHALLENGE_OWNERSHIP_REQUIRED,
          '본인 기관의 Challenge만 삭제할 수 있습니다.',
        ),
      );
    }

    /*
     * 한 번이라도 운영된 Challenge는
     * 기존 기록을 보존하기 위해 삭제할 수 없다.
     */
    if (challenge.status !== 'DRAFT') {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_DELETE_DRAFT_ONLY,
          '운영 전인 DRAFT Challenge만 삭제할 수 있습니다. 한 번이라도 운영한 Challenge는 기록 보존을 위해 삭제할 수 없습니다.',
        ),
      );
    }

    const participation = await db.orm.public.ChallengeParticipation.first({
      challengeId,
    });

    if (participation) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_DELETE_HAS_PARTICIPATION,
          '참여 기록이 존재하는 Challenge는 삭제할 수 없습니다.',
        ),
      );
    }

    const missions = await db.orm.public.Mission.where({
      challengeId,
    }).all();

    /*
     * Mission 완료 기록 존재 여부 확인
     */
    for (const mission of missions) {
      const completion = await db.orm.public.MissionCompletion.first({
        missionId: mission.id,
      });

      if (completion) {
        throw new ConflictException(
          createApiError(
            HttpStatus.CONFLICT,
            ErrorCode.CHALLENGE_DELETE_HAS_COMPLETION,
            'Mission 완료 기록이 존재하는 Challenge는 삭제할 수 없습니다.',
          ),
        );
      }
    }

    /*
     * 예외적으로 DRAFT 상태에 배지 버전이
     * 남아 있는 경우도 기록 보존을 위해
     * 삭제를 차단한다.
     */
    const badgeVersion = await db.orm.public.BadgeVersion.first({
      challengeId,
    });

    if (badgeVersion) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.CHALLENGE_DELETE_DRAFT_ONLY,
          '완료 배지 버전 기록이 존재하는 Challenge는 삭제할 수 없습니다.',
        ),
      );
    }

    const coverImageKey = challenge.coverImageKey;

    const badgeCenterImageKey = challenge.badgeCenterImageKey;

    /*
     * 기존 DB 트랜잭션 유지
     *
     * ChallengeTranslation
     * MissionTranslation
     * ChallengeBadgeTranslation
     *
     * 삭제되는 부모 레코드의 번역은
     * FK ON DELETE CASCADE에 따라 정리된다.
     *
     * 운영된 Challenge 및 과거 BadgeVersion은
     * 삭제 대상에 포함되지 않는다.
     */
    await db.transaction(async (tx) => {
      for (const mission of missions) {
        await tx.orm.public.Mission.where({
          id: mission.id,
        }).delete();
      }

      await tx.orm.public.Challenge.where({
        id: challengeId,
      }).delete();
    });

    if (coverImageKey) {
      try {
        await deleteChallengeCover(coverImageKey);
      } catch {}
    }

    /*
     * 삭제 가능한 DRAFT Challenge의
     * 배지 중앙 이미지를 정리한다.
     *
     * 다른 BadgeVersion에서 사용 중인 이미지는
     * 삭제하지 않는다.
     */
    if (badgeCenterImageKey) {
      try {
        const usedByVersion =
          await this.isBadgeImageUsedByVersion(badgeCenterImageKey);

        if (!usedByVersion) {
          await deleteBadgeCenterImage(badgeCenterImageKey);
        }
      } catch {}
    }

    return {
      message: 'Challenge가 삭제되었습니다.',

      deletedChallengeId: challengeId,
    };
  }
}
