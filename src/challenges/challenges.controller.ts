import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

import { FileInterceptor } from '@nestjs/platform-express';

import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';

import {
  MAX_BADGE_CENTER_IMAGE_FILE_SIZE,
  MAX_CHALLENGE_COVER_FILE_SIZE,
  type BadgeCenterImageUploadFile,
  type ChallengeCoverUploadFile,
} from '../storage/supabase-storage';

import { ContentTranslationsService } from '../content-translations/content-translations.service';

import { ChallengesService } from './challenges.service';

import { CreateChallengeDto } from './dto/create-challenge.dto';
import { UpdateChallengeDto } from './dto/update-challenge.dto';

import { SaveChallengeTranslationDto } from './dto/save-challenge-translation.dto';
import { SaveBadgeTranslationDto } from './dto/save-badge-translation.dto';

@Controller('challenges')
export class ChallengesController {
  constructor(
    private readonly challengesService: ChallengesService,

    private readonly contentTranslationsService: ContentTranslationsService,
  ) {}

  /*
   * ==========================================================
   * 여행자 및 기관 Challenge 조회
   * ==========================================================
   */

  /*
   * 누구나 현재 실제 운영 중인 Challenge 목록 조회
   *
   * GET /challenges
   * GET /challenges?locale=ko
   * GET /challenges?locale=en
   * GET /challenges?locale=ja
   * GET /challenges?locale=zh-CN
   *
   * 번역이 없으면 한국어 원본을 반환한다.
   */
  @Get()
  async findActive(
    @Query('locale')
    locale?: string,
  ) {
    const result = await this.challengesService.findActive();

    const challenges = await this.contentTranslationsService.localizeChallenges(
      result.challenges,
      locale,
    );

    return {
      ...result,

      challenges,
    };
  }

  /*
   * INSTITUTION:
   * 본인 기관 Challenge 전체 조회
   *
   * locale 미지정 또는 ko:
   * 한국어 원본 반환
   *
   * en / ja / zh-CN:
   * 저장된 번역 반환
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Get('institution/me')
  async findInstitutionChallenges(
    @Req()
    request: AuthenticatedRequest,

    @Query('locale')
    locale?: string,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge를 관리할 수 있습니다.',
      );
    }

    const result =
      await this.challengesService.findInstitutionChallenges(institutionId);

    const challenges = await this.contentTranslationsService.localizeChallenges(
      result.challenges,
      locale,
    );

    return {
      ...result,

      challenges,
    };
  }

  /*
   * INSTITUTION:
   * 본인 기관의 특정 Challenge 상세 조회
   *
   * Challenge:
   * 제목 / 설명 / 지역
   *
   * Mission:
   * 제목 / 설명 / 주소 / QR 설치 위치 안내
   *
   * 원본 수정 화면은 locale 없이 호출한다.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Get('institution/:id')
  async findInstitutionChallengeById(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,

    @Query('locale')
    locale?: string,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge를 관리할 수 있습니다.',
      );
    }

    const result = await this.challengesService.findInstitutionChallengeById(
      challengeId,
      institutionId,
    );

    const [challenge, missions] = await Promise.all([
      this.contentTranslationsService.localizeChallenge(
        result.challenge,
        locale,
      ),

      this.contentTranslationsService.localizeMissions(result.missions, locale),
    ]);

    return {
      ...result,

      challenge,

      missions,
    };
  }

  /*
   * ==========================================================
   * Challenge 다국어 콘텐츠 관리
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * 본인 기관 Challenge의 전체 번역 조회
   *
   * GET /challenges/:id/translations
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Get(':id/translations')
  findChallengeTranslations(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge 번역을 조회할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.getInstitutionChallengeTranslations(
      challengeId,
      institutionId,
    );
  }

  /*
   * INSTITUTION:
   * 특정 언어의 Challenge 직접 번역 저장
   *
   * PATCH /challenges/:id/translations/:locale
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Patch(':id/translations/:locale')
  saveChallengeTranslation(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Param('locale')
    locale: string,

    @Req()
    request: AuthenticatedRequest,

    @Body()
    dto: SaveChallengeTranslationDto,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge 번역을 저장할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.saveManualChallengeTranslation(
      challengeId,
      institutionId,
      locale,
      dto,
    );
  }

  /*
   * ==========================================================
   * Challenge + Mission 전체 콘텐츠 자동 번역
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * 본인 기관 Challenge의 전체 콘텐츠 일괄 자동 번역
   *
   * POST /challenges/:id/translations/content/auto
   *
   * 현재 처리 대상:
   * 1. Challenge 기본정보
   * 2. 해당 Challenge에 소속된 모든 Mission
   * 3. 영어 / 일본어 / 중국어
   *
   * 배지 번역은 별도 API를 통해 처리한다.
   * 전체 콘텐츠 일괄 번역 연동은 추후 진행한다.
   *
   * content/auto 고정 경로는
   * :locale/auto 경로보다 먼저 선언한다.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post(':id/translations/content/auto')
  @HttpCode(200)
  generateAllContentTranslations(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 전체 콘텐츠 자동 번역을 실행할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.generateAllContentTranslations(
      challengeId,
      institutionId,
    );
  }

  /*
   * INSTITUTION:
   * Challenge 기본정보 전체 언어 자동 번역
   *
   * POST /challenges/:id/translations/auto
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post(':id/translations/auto')
  generateAllChallengeTranslations(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge 자동 번역을 실행할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.generateAllChallengeTranslations(
      challengeId,
      institutionId,
    );
  }

  /*
   * INSTITUTION:
   * Challenge 기본정보 특정 언어 자동 번역
   *
   * POST /challenges/:id/translations/:locale/auto
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post(':id/translations/:locale/auto')
  generateChallengeTranslation(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Param('locale')
    locale: string,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge 자동 번역을 실행할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.generateChallengeTranslation(
      challengeId,
      institutionId,
      locale,
    );
  }

  /*
   * ==========================================================
   * 기관의 현재 완료 배지 다국어 콘텐츠 관리
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * 현재 설정 중인 완료 배지의 전체 번역 조회
   *
   * GET /challenges/:id/badge-translations
   *
   * 한국어 원본:
   * Challenge.badgeName
   * Challenge.badgeDescription
   *
   * 외국어 번역:
   * ChallengeBadgeTranslation
   *
   * 기존 지급 배지의 BadgeVersion 번역과
   * 독립적으로 관리한다.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Get(':id/badge-translations')
  findChallengeBadgeTranslations(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 완료 배지 번역을 조회할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.getInstitutionChallengeBadgeTranslations(
      challengeId,
      institutionId,
    );
  }

  /*
   * INSTITUTION:
   * 현재 완료 배지의 특정 언어 직접 번역 저장
   *
   * PATCH /challenges/:id/badge-translations/en
   * PATCH /challenges/:id/badge-translations/ja
   * PATCH /challenges/:id/badge-translations/zh-CN
   *
   * name / description만 수정한다.
   *
   * 한국어 원본, 배지 디자인 및 기존 지급 이력은
   * 변경하지 않는다.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Patch(':id/badge-translations/:locale')
  saveChallengeBadgeTranslation(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Param('locale')
    locale: string,

    @Req()
    request: AuthenticatedRequest,

    @Body()
    dto: SaveBadgeTranslationDto,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 완료 배지 번역을 저장할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.saveManualChallengeBadgeTranslation(
      challengeId,
      institutionId,
      locale,
      dto,
    );
  }

  /*
   * INSTITUTION:
   * 현재 완료 배지의 모든 외국어 자동 번역
   *
   * POST /challenges/:id/badge-translations/auto
   *
   * 기관 직접 번역은 유지하고
   * 미번역 또는 갱신이 필요한 AUTO 번역만 처리한다.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post(':id/badge-translations/auto')
  @HttpCode(200)
  generateAllChallengeBadgeTranslations(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 완료 배지 자동 번역을 실행할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.generateAllChallengeBadgeTranslations(
      challengeId,
      institutionId,
    );
  }

  /*
   * INSTITUTION:
   * 현재 완료 배지의 특정 언어 자동 번역
   *
   * POST /challenges/:id/badge-translations/:locale/auto
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post(':id/badge-translations/:locale/auto')
  @HttpCode(200)
  generateChallengeBadgeTranslation(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Param('locale')
    locale: string,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 완료 배지 자동 번역을 실행할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.generateChallengeBadgeTranslation(
      challengeId,
      institutionId,
      locale,
    );
  }

  /*
   * ==========================================================
   * 실제 지급된 BadgeVersion 다국어 콘텐츠 관리
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * 특정 배지 버전의 전체 번역 조회
   *
   * GET /challenges/badge-versions/:versionId/translations
   *
   * versionId는 BadgeVersion의 DB 기본키다.
   * Challenge 내부 버전 번호와 구분한다.
   *
   * 번역 대상 원본은 해당 BadgeVersion의
   * name / description이다.
   *
   * 기관 소유권은 번역 서비스에서
   * BadgeVersion의 상위 Challenge를 기준으로 검사한다.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Get('badge-versions/:versionId/translations')
  findBadgeVersionTranslations(
    @Param('versionId', ParseIntPipe)
    badgeVersionId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 배지 버전 번역을 조회할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.getInstitutionBadgeVersionTranslations(
      badgeVersionId,
      institutionId,
    );
  }

  /*
   * INSTITUTION:
   * 특정 배지 버전의 직접 번역 저장
   *
   * PATCH
   * /challenges/badge-versions/:versionId/translations/:locale
   *
   * BadgeVersionTranslation만 수정한다.
   *
   * BadgeVersion의 이름, 설명, 디자인,
   * 버전 번호 및 UserBadge는 변경하지 않는다.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Patch('badge-versions/:versionId/translations/:locale')
  saveBadgeVersionTranslation(
    @Param('versionId', ParseIntPipe)
    badgeVersionId: number,

    @Param('locale')
    locale: string,

    @Req()
    request: AuthenticatedRequest,

    @Body()
    dto: SaveBadgeTranslationDto,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 배지 버전 번역을 저장할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.saveManualBadgeVersionTranslation(
      badgeVersionId,
      institutionId,
      locale,
      dto,
    );
  }

  /*
   * INSTITUTION:
   * 특정 배지 버전의 전체 언어 자동 번역
   *
   * POST
   * /challenges/badge-versions/:versionId/translations/auto
   *
   * 해당 배지 버전이 생성될 당시의
   * 한국어 원본을 기준으로 번역한다.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post('badge-versions/:versionId/translations/auto')
  @HttpCode(200)
  generateAllBadgeVersionTranslations(
    @Param('versionId', ParseIntPipe)
    badgeVersionId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 배지 버전 자동 번역을 실행할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.generateAllBadgeVersionTranslations(
      badgeVersionId,
      institutionId,
    );
  }

  /*
   * INSTITUTION:
   * 특정 배지 버전의 특정 언어 자동 번역
   *
   * POST
   * /challenges/badge-versions/:versionId/translations/:locale/auto
   *
   * 다른 언어 및 다른 배지 버전에는
   * 영향을 주지 않는다.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post('badge-versions/:versionId/translations/:locale/auto')
  @HttpCode(200)
  generateBadgeVersionTranslation(
    @Param('versionId', ParseIntPipe)
    badgeVersionId: number,

    @Param('locale')
    locale: string,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 배지 버전 자동 번역을 실행할 수 있습니다.',
      );
    }

    return this.contentTranslationsService.generateBadgeVersionTranslation(
      badgeVersionId,
      institutionId,
      locale,
    );
  }

  /*
   * ==========================================================
   * 여행자 Challenge 진행률 및 상세 조회
   * ==========================================================
   */

  /*
   * USER:
   * 특정 Challenge의 본인 진행률 조회
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('USER')
  @Get(':id/progress')
  findProgress(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    return this.challengesService.findProgress(request.user.id, challengeId);
  }

  /*
   * 누구나 현재 실제 운영 중인 Challenge 상세 조회
   *
   * GET /challenges/:id
   * GET /challenges/:id?locale=ko
   * GET /challenges/:id?locale=en
   * GET /challenges/:id?locale=ja
   * GET /challenges/:id?locale=zh-CN
   *
   * 현재 저장된 Challenge 및 Mission 번역을 반환한다.
   * 조회 시 Google Translation API를 호출하지 않는다.
   *
   * 배지 다국어 표시 데이터 연동은
   * 기존 배지 응답 구조를 확인한 후 진행한다.
   */
  @Get(':id')
  async findActiveById(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Query('locale')
    locale?: string,
  ) {
    const result = await this.challengesService.findActiveById(challengeId);

    const [challenge, missions] = await Promise.all([
      this.contentTranslationsService.localizeChallenge(
        result.challenge,
        locale,
      ),

      this.contentTranslationsService.localizeMissions(result.missions, locale),
    ]);

    return {
      ...result,

      challenge,

      missions,
    };
  }

  /*
   * ==========================================================
   * Challenge 생성 및 기본정보 관리
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * Challenge 생성
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @UseInterceptors(
    FileInterceptor('coverImage', {
      limits: {
        fileSize: MAX_CHALLENGE_COVER_FILE_SIZE,
      },
    }),
  )
  @Post()
  create(
    @Req()
    request: AuthenticatedRequest,

    @Body()
    dto: CreateChallengeDto,

    @UploadedFile()
    coverImage?: ChallengeCoverUploadFile,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge를 생성할 수 있습니다.',
      );
    }

    return this.challengesService.create(institutionId, dto, coverImage);
  }

  /*
   * INSTITUTION:
   * Challenge 기본정보 수정
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Patch(':id')
  update(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,

    @Body()
    dto: UpdateChallengeDto,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge를 수정할 수 있습니다.',
      );
    }

    return this.challengesService.update(challengeId, institutionId, dto);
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
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @UseInterceptors(
    FileInterceptor('coverImage', {
      limits: {
        fileSize: MAX_CHALLENGE_COVER_FILE_SIZE,
      },
    }),
  )
  @Post(':id/cover')
  replaceCover(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,

    @UploadedFile()
    coverImage?: ChallengeCoverUploadFile,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge 대표사진을 수정할 수 있습니다.',
      );
    }

    return this.challengesService.replaceCover(
      challengeId,
      institutionId,
      coverImage,
    );
  }

  /*
   * INSTITUTION:
   * Challenge 대표사진 삭제
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Delete(':id/cover')
  removeCover(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge 대표사진을 삭제할 수 있습니다.',
      );
    }

    return this.challengesService.removeCover(challengeId, institutionId);
  }

  /*
   * ==========================================================
   * Challenge 완료 배지 이미지 관리
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * 완료 배지 중앙 이미지 등록 또는 교체
   *
   * multipart/form-data
   *
   * badgeImage = 이미지 파일
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @UseInterceptors(
    FileInterceptor('badgeImage', {
      limits: {
        fileSize: MAX_BADGE_CENTER_IMAGE_FILE_SIZE,
      },
    }),
  )
  @Post(':id/badge-image')
  replaceBadgeCenterImage(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,

    @UploadedFile()
    badgeImage?: BadgeCenterImageUploadFile,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 완료 배지 이미지를 수정할 수 있습니다.',
      );
    }

    return this.challengesService.replaceBadgeCenterImage(
      challengeId,
      institutionId,
      badgeImage,
    );
  }

  /*
   * INSTITUTION:
   * 완료 배지 중앙 이미지 삭제
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Delete(':id/badge-image')
  removeBadgeCenterImage(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 완료 배지 이미지를 삭제할 수 있습니다.',
      );
    }

    return this.challengesService.removeBadgeCenterImage(
      challengeId,
      institutionId,
    );
  }

  /*
   * ==========================================================
   * Challenge 운영 상태 관리
   * ==========================================================
   */

  /*
   * INSTITUTION:
   * 최초 운영 시작
   *
   * DRAFT → ACTIVE
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post(':id/activate')
  activate(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge를 운영할 수 있습니다.',
      );
    }

    return this.challengesService.activate(challengeId, institutionId);
  }

  /*
   * INSTITUTION:
   * 운영 일시 중단
   *
   * ACTIVE → PAUSED
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post(':id/pause')
  pause(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge 운영을 중단할 수 있습니다.',
      );
    }

    return this.challengesService.pause(challengeId, institutionId);
  }

  /*
   * INSTITUTION:
   * 운영 재개
   *
   * PAUSED → ACTIVE
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post(':id/resume')
  resume(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge 운영을 재개할 수 있습니다.',
      );
    }

    return this.challengesService.resume(challengeId, institutionId);
  }

  /*
   * INSTITUTION:
   * Challenge 최종 종료
   *
   * ACTIVE 또는 PAUSED → ENDED
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Post(':id/end')
  end(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge를 종료할 수 있습니다.',
      );
    }

    return this.challengesService.end(challengeId, institutionId);
  }

  /*
   * INSTITUTION:
   * DRAFT Challenge 삭제
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSTITUTION')
  @Delete(':id')
  remove(
    @Param('id', ParseIntPipe)
    challengeId: number,

    @Req()
    request: AuthenticatedRequest,
  ) {
    const institutionId = request.user.institutionId;

    if (institutionId === null) {
      throw new ForbiddenException(
        '기관과 연결된 계정만 Challenge를 삭제할 수 있습니다.',
      );
    }

    return this.challengesService.remove(challengeId, institutionId);
  }
}
