import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';

import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

import { createHash, randomBytes, randomInt } from 'crypto';

import * as bcrypt from 'bcryptjs';

import { db } from '../prisma/db';
import { MailService } from '../mail/mail.service';

import { ErrorCode } from '../common/errors/error-codes';
import { createApiError } from '../common/errors/api-error';

type AdminUserQuery = {
  search?: string;

  role?: 'USER' | 'INSTITUTION' | 'ADMIN';

  status?: 'ACTIVE' | 'SUSPENDED' | 'DELETED';
};

type SupabaseGoogleUser = {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;

  app_metadata?: {
    provider?: string;
    providers?: string[];
  };

  user_metadata?: {
    name?: string;
    full_name?: string;
  };

  identities?: Array<{
    provider?: string;

    identity_data?: {
      sub?: string;
      email?: string;
    };
  }>;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly mailService: MailService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  /*
   * 관리자 회원관리 화면에 반환할 사용자 정보
   *
   * passwordHash, googleSub 등의 민감한 값은
   * 반환하지 않는다.
   */
  private toAdminPublicUser(user: {
    id: number;
    email: string;
    nickname: string | null;
    emailVerified: boolean;
    role: 'USER' | 'INSTITUTION' | 'ADMIN';
    status: 'ACTIVE' | 'SUSPENDED' | 'DELETED';
    suspendedAt: string | null;
    suspensionReason: string | null;
    deletedAt: string | null;
    institutionId: number | null;
    createdAt: string;
    updatedAt: string;
  }) {
    return {
      id: user.id,

      email: user.email,

      nickname: user.nickname,

      emailVerified: user.emailVerified,

      role: user.role,

      status: user.status,

      institutionId: user.institutionId,

      suspendedAt: user.suspendedAt,

      suspensionReason: user.suspensionReason,

      deletedAt: user.deletedAt,

      createdAt: user.createdAt,

      updatedAt: user.updatedAt,
    };
  }

  /*
   * 회원가입용 이메일 인증번호 발송
   */
  async sendEmailVerificationCode(email: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await db.orm.public.User.first({
      email: normalizedEmail,
    });

    if (existingUser) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.AUTH_EMAIL_ALREADY_EXISTS,
          '이미 가입된 이메일입니다.',
        ),
      );
    }

    const code = randomInt(100000, 1000000).toString();

    const codeHash = await bcrypt.hash(code, 10);

    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await db.orm.public.EmailVerification.upsert({
      create: {
        email: normalizedEmail,

        codeHash,

        expiresAt,

        attemptCount: 0,

        verifiedAt: null,

        verificationTokenHash: null,

        verificationTokenExpiresAt: null,
      },

      update: {
        codeHash,

        expiresAt,

        attemptCount: 0,

        verifiedAt: null,

        verificationTokenHash: null,

        verificationTokenExpiresAt: null,
      },

      conflictOn: {
        email: normalizedEmail,
      },
    });

    await this.mailService.sendVerificationCode(normalizedEmail, code);

    return {
      message: '인증번호를 이메일로 전송했습니다.',
    };
  }

  /*
   * 이메일 인증번호 확인
   */
  async verifyEmailCode(email: string, code: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const verification = await db.orm.public.EmailVerification.first({
      email: normalizedEmail,
    });

    if (!verification) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_VERIFICATION_CODE_REQUIRED,
          '인증번호를 먼저 요청해주세요.',
        ),
      );
    }

    if (new Date(verification.expiresAt).getTime() < Date.now()) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_VERIFICATION_CODE_EXPIRED,
          '인증번호가 만료되었습니다. 새 인증번호를 요청해주세요.',
        ),
      );
    }

    if (verification.attemptCount >= 5) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_VERIFICATION_CODE_ATTEMPTS_EXCEEDED,
          '인증번호 입력 횟수를 초과했습니다. 새 인증번호를 요청해주세요.',
        ),
      );
    }

    const matches = await bcrypt.compare(code, verification.codeHash);

    if (!matches) {
      await db.orm.public.EmailVerification.where({
        id: verification.id,
      }).update({
        attemptCount: verification.attemptCount + 1,
      });

      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_VERIFICATION_CODE_INVALID,
          '인증번호가 올바르지 않습니다.',
        ),
      );
    }

    const verificationToken = randomBytes(32).toString('hex');

    const verificationTokenHash = createHash('sha256')
      .update(verificationToken)
      .digest('hex');

    const verificationTokenExpiresAt = new Date(
      Date.now() + 15 * 60 * 1000,
    ).toISOString();

    await db.orm.public.EmailVerification.where({
      id: verification.id,
    }).update({
      verifiedAt: new Date().toISOString(),

      verificationTokenHash,

      verificationTokenExpiresAt,
    });

    return {
      message: '이메일 인증이 완료되었습니다.',

      verificationToken,
    };
  }

  /*
   * 회원가입
   */
  async register(
    email: string,
    verificationToken: string,
    password: string,
    nickname: string,
  ) {
    const normalizedEmail = email.trim().toLowerCase();

    const normalizedNickname = nickname.trim();

    if (normalizedNickname.length < 2) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_NICKNAME_TOO_SHORT,
          '닉네임은 최소 2자 이상이어야 합니다.',
        ),
      );
    }

    const existingUser = await db.orm.public.User.first({
      email: normalizedEmail,
    });

    if (existingUser) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.AUTH_EMAIL_ALREADY_EXISTS,
          '이미 가입된 이메일입니다.',
        ),
      );
    }

    const verification = await db.orm.public.EmailVerification.first({
      email: normalizedEmail,
    });

    if (!verification) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_EMAIL_VERIFICATION_REQUIRED,
          '이메일 인증을 먼저 진행해주세요.',
        ),
      );
    }

    if (
      !verification.verifiedAt ||
      !verification.verificationTokenHash ||
      !verification.verificationTokenExpiresAt
    ) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_EMAIL_VERIFICATION_INCOMPLETE,
          '이메일 인증이 완료되지 않았습니다.',
        ),
      );
    }

    if (
      new Date(verification.verificationTokenExpiresAt).getTime() < Date.now()
    ) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_EMAIL_VERIFICATION_EXPIRED,
          '이메일 인증 정보가 만료되었습니다. 다시 인증해주세요.',
        ),
      );
    }

    const submittedTokenHash = createHash('sha256')
      .update(verificationToken)
      .digest('hex');

    if (submittedTokenHash !== verification.verificationTokenHash) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_EMAIL_VERIFICATION_INVALID,
          '유효하지 않은 이메일 인증 정보입니다.',
        ),
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const emailVerifiedAt = verification.verifiedAt;

    const user = await db.transaction(async (tx) => {
      const createdUser = await tx.orm.public.User.create({
        email: normalizedEmail,

        nickname: normalizedNickname,

        passwordHash,

        googleSub: null,

        emailVerified: true,

        emailVerifiedAt,

        institutionId: null,
      });

      await tx.orm.public.EmailVerification.where({
        id: verification.id,
      }).delete();

      return createdUser;
    });

    return {
      message: '회원가입이 완료되었습니다.',

      user: {
        id: user.id,

        email: user.email,

        nickname: user.nickname,

        role: user.role,

        status: user.status,

        emailVerified: user.emailVerified,

        createdAt: user.createdAt,
      },
    };
  }

  /*
   * 로그인
   */
  async login(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await db.orm.public.User.first({
      email: normalizedEmail,
    });

    if (!user || !user.passwordHash) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_INVALID_CREDENTIALS,
          '이메일 또는 비밀번호가 올바르지 않습니다.',
        ),
      );
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);

    if (!passwordMatches) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_INVALID_CREDENTIALS,
          '이메일 또는 비밀번호가 올바르지 않습니다.',
        ),
      );
    }

    if (user.status === 'SUSPENDED') {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_ACCOUNT_SUSPENDED,
          '정지된 계정입니다.',
        ),
      );
    }

    if (user.status === 'DELETED') {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_ACCOUNT_UNAVAILABLE,
          '사용할 수 없는 계정입니다.',
        ),
      );
    }

    if (!user.emailVerified) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_EMAIL_NOT_VERIFIED,
          '이메일 인증이 완료되지 않은 계정입니다.',
        ),
      );
    }

    const accessToken = await this.jwtService.signAsync({
      sub: user.id,

      role: user.role,

      institutionId: user.institutionId,
    });

    return {
      message: '로그인에 성공했습니다.',

      accessToken,

      user: {
        id: user.id,

        email: user.email,

        nickname: user.nickname,

        role: user.role,

        status: user.status,

        institutionId: user.institutionId,
      },
    };
  }

  /*
   * Google 간편가입 / 로그인
   *
   * Supabase Auth에서 발급된 access token을
   * Supabase Auth 서버에 다시 전달하여 검증한다.
   *
   * 규칙
   *
   * 1. googleSub가 이미 존재
   *    → 기존 계정 로그인
   *
   * 2. googleSub 없음 + 같은 이메일도 없음
   *    → 새로운 USER 생성
   *
   * 3. googleSub 없음 + 같은 이메일 계정 존재
   *    → 자동 연결하지 않고 로그인 차단
   */
  async googleLogin(supabaseAccessToken: string) {
    const accessToken = supabaseAccessToken.trim();

    if (!accessToken) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_GOOGLE_TOKEN_REQUIRED,
          'Google 로그인 정보를 확인할 수 없습니다.',
        ),
      );
    }

    const supabaseUrl = this.configService.getOrThrow<string>('SUPABASE_URL');

    const supabaseSecretKey = this.configService.getOrThrow<string>(
      'SUPABASE_SECRET_KEY',
    );

    const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',

      headers: {
        Authorization: `Bearer ${accessToken}`,

        apikey: supabaseSecretKey,
      },
    });

    if (!response.ok) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_GOOGLE_TOKEN_INVALID,
          '유효하지 않은 Google 로그인 정보입니다.',
        ),
      );
    }

    const supabaseUser = (await response.json()) as SupabaseGoogleUser;

    const googleIdentity = supabaseUser.identities?.find(
      (identity) => identity.provider === 'google',
    );

    if (!googleIdentity) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_GOOGLE_IDENTITY_REQUIRED,
          'Google로 인증된 사용자가 아닙니다.',
        ),
      );
    }

    const googleSub = googleIdentity.identity_data?.sub?.trim();

    if (!googleSub) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_GOOGLE_SUB_MISSING,
          'Google 계정 식별 정보를 확인할 수 없습니다.',
        ),
      );
    }

    const normalizedEmail = supabaseUser.email?.trim().toLowerCase();

    if (!normalizedEmail) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_GOOGLE_EMAIL_MISSING,
          'Google 계정에서 이메일 정보를 확인할 수 없습니다.',
        ),
      );
    }

    if (!supabaseUser.email_confirmed_at) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_GOOGLE_EMAIL_NOT_VERIFIED,
          'Google 이메일 인증을 확인할 수 없습니다.',
        ),
      );
    }

    const googleUser = await db.orm.public.User.first({
      googleSub,
    });

    if (googleUser) {
      if (googleUser.status === 'SUSPENDED') {
        throw new ForbiddenException(
          createApiError(
            HttpStatus.FORBIDDEN,
            ErrorCode.AUTH_ACCOUNT_SUSPENDED,
            '정지된 계정입니다.',
          ),
        );
      }

      if (googleUser.status === 'DELETED') {
        throw new ForbiddenException(
          createApiError(
            HttpStatus.FORBIDDEN,
            ErrorCode.AUTH_ACCOUNT_UNAVAILABLE,
            '사용할 수 없는 계정입니다.',
          ),
        );
      }

      const koreaTripQuestAccessToken = await this.jwtService.signAsync({
        sub: googleUser.id,

        role: googleUser.role,

        institutionId: googleUser.institutionId,
      });

      return {
        message: 'Google 로그인에 성공했습니다.',

        accessToken: koreaTripQuestAccessToken,

        user: {
          id: googleUser.id,

          email: googleUser.email,

          nickname: googleUser.nickname,

          role: googleUser.role,

          status: googleUser.status,

          institutionId: googleUser.institutionId,
        },
      };
    }

    const existingEmailUser = await db.orm.public.User.first({
      email: normalizedEmail,
    });

    if (existingEmailUser) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.AUTH_GOOGLE_EXISTING_EMAIL_ACCOUNT,
          '이미 이메일로 가입된 계정입니다. 기존 이메일 계정으로 로그인한 뒤 Google 계정을 연결해주세요.',
        ),
      );
    }

    const googleName = (
      supabaseUser.user_metadata?.full_name ??
      supabaseUser.user_metadata?.name ??
      ''
    ).trim();

    const nickname = googleName.length >= 2 ? googleName : null;

    const now = new Date().toISOString();

    const createdUser = await db.orm.public.User.create({
      email: normalizedEmail,

      nickname,

      passwordHash: null,

      googleSub,

      emailVerified: true,

      emailVerifiedAt: now,

      institutionId: null,
    });

    const koreaTripQuestAccessToken = await this.jwtService.signAsync({
      sub: createdUser.id,

      role: createdUser.role,

      institutionId: createdUser.institutionId,
    });

    return {
      message: 'Google 간편가입 및 로그인에 성공했습니다.',

      accessToken: koreaTripQuestAccessToken,

      user: {
        id: createdUser.id,

        email: createdUser.email,

        nickname: createdUser.nickname,

        role: createdUser.role,

        status: createdUser.status,

        institutionId: createdUser.institutionId,
      },
    };
  }

  /*
   * 기존 이메일 계정에 Google 계정 연결
   *
   * 조건
   *
   * 1. 현재 로그인된 Korea Trip Quest 사용자여야 한다.
   * 2. Supabase access token이 실제 Google 인증 세션이어야 한다.
   * 3. Google 이메일과 현재 계정 이메일이 같아야 한다.
   * 4. 해당 Google 계정이 다른 사용자에게 연결되어 있으면 안 된다.
   */
  async linkGoogleAccount(userId: number, supabaseAccessToken: string) {
    const accessToken = supabaseAccessToken.trim();

    if (!accessToken) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_GOOGLE_TOKEN_REQUIRED,
          'Google 로그인 정보를 확인할 수 없습니다.',
        ),
      );
    }

    const currentUser = await db.orm.public.User.first({
      id: userId,
    });

    if (!currentUser) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_USER_NOT_FOUND,
          '사용자를 찾을 수 없습니다.',
        ),
      );
    }

    if (currentUser.status !== 'ACTIVE') {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_ACCOUNT_UNAVAILABLE,
          '사용할 수 없는 계정입니다.',
        ),
      );
    }

    if (currentUser.googleSub) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.AUTH_GOOGLE_ALREADY_LINKED,
          '이미 Google 계정이 연결되어 있습니다.',
        ),
      );
    }

    const supabaseUrl = this.configService.getOrThrow<string>('SUPABASE_URL');

    const supabaseSecretKey = this.configService.getOrThrow<string>(
      'SUPABASE_SECRET_KEY',
    );

    const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',

      headers: {
        Authorization: `Bearer ${accessToken}`,

        apikey: supabaseSecretKey,
      },
    });

    if (!response.ok) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_GOOGLE_TOKEN_INVALID,
          '유효하지 않은 Google 로그인 정보입니다.',
        ),
      );
    }

    const supabaseUser = (await response.json()) as SupabaseGoogleUser;

    const googleIdentity = supabaseUser.identities?.find(
      (identity) => identity.provider === 'google',
    );

    if (!googleIdentity) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_GOOGLE_IDENTITY_REQUIRED,
          'Google로 인증된 사용자가 아닙니다.',
        ),
      );
    }

    const googleSub = googleIdentity.identity_data?.sub?.trim();

    if (!googleSub) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_GOOGLE_SUB_MISSING,
          'Google 계정 식별 정보를 확인할 수 없습니다.',
        ),
      );
    }

    const googleEmail = supabaseUser.email?.trim().toLowerCase();

    if (!googleEmail) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_GOOGLE_EMAIL_MISSING,
          'Google 계정에서 이메일 정보를 확인할 수 없습니다.',
        ),
      );
    }

    if (!supabaseUser.email_confirmed_at) {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_GOOGLE_EMAIL_NOT_VERIFIED,
          'Google 이메일 인증을 확인할 수 없습니다.',
        ),
      );
    }

    const currentEmail = currentUser.email.trim().toLowerCase();

    if (googleEmail !== currentEmail) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.AUTH_GOOGLE_EMAIL_MISMATCH,
          '현재 로그인된 계정과 동일한 이메일의 Google 계정만 연결할 수 있습니다.',
        ),
      );
    }

    const existingGoogleUser = await db.orm.public.User.first({
      googleSub,
    });

    if (existingGoogleUser && existingGoogleUser.id !== currentUser.id) {
      throw new ConflictException(
        createApiError(
          HttpStatus.CONFLICT,
          ErrorCode.AUTH_GOOGLE_LINKED_TO_ANOTHER_ACCOUNT,
          '이미 다른 계정에 연결된 Google 계정입니다.',
        ),
      );
    }

    const updatedUser = await db.orm.public.User.where({
      id: currentUser.id,
    }).update({
      googleSub,
    });

    if (!updatedUser) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_GOOGLE_LINK_FAILED,
          'Google 계정 연결에 실패했습니다.',
        ),
      );
    }

    return {
      message: 'Google 계정이 연결되었습니다.',

      user: {
        id: updatedUser.id,

        email: updatedUser.email,

        nickname: updatedUser.nickname,

        role: updatedUser.role,

        status: updatedUser.status,

        institutionId: updatedUser.institutionId,
      },
    };
  }

  /*
   * 현재 로그인 사용자 정보
   *
   * googleSub 실제 값은 프론트에 공개하지 않고
   * Google 계정 연결 여부만 boolean으로 반환한다.
   */
  async getCurrentUser(userId: number) {
    const user = await db.orm.public.User.first({
      id: userId,
    });

    if (!user) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_USER_NOT_FOUND,
          '사용자를 찾을 수 없습니다.',
        ),
      );
    }

    if (user.status === 'SUSPENDED') {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_ACCOUNT_SUSPENDED,
          '정지된 계정입니다.',
        ),
      );
    }

    if (user.status === 'DELETED') {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_ACCOUNT_UNAVAILABLE,
          '사용할 수 없는 계정입니다.',
        ),
      );
    }

    return {
      user: {
        id: user.id,

        email: user.email,

        nickname: user.nickname,

        role: user.role,

        status: user.status,

        institutionId: user.institutionId,

        googleConnected: Boolean(user.googleSub),
      },
    };
  }

  /*
   * 로그인 사용자 비밀번호 변경
   */
  async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await db.orm.public.User.first({
      id: userId,
    });

    if (!user) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_USER_NOT_FOUND,
          '사용자를 찾을 수 없습니다.',
        ),
      );
    }

    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_ACCOUNT_UNAVAILABLE,
          '사용할 수 없는 계정입니다.',
        ),
      );
    }

    if (!user.passwordHash) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_PASSWORD_CHANGE_UNAVAILABLE,
          '비밀번호로 가입한 계정에서만 비밀번호를 변경할 수 있습니다.',
        ),
      );
    }

    const currentPasswordMatches = await bcrypt.compare(
      currentPassword,
      user.passwordHash,
    );

    if (!currentPasswordMatches) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_CURRENT_PASSWORD_INVALID,
          '현재 비밀번호가 올바르지 않습니다.',
        ),
      );
    }

    const samePassword = await bcrypt.compare(newPassword, user.passwordHash);

    if (samePassword) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_NEW_PASSWORD_SAME,
          '새 비밀번호는 현재 비밀번호와 다르게 설정해주세요.',
        ),
      );
    }

    const newPasswordHash = await bcrypt.hash(newPassword, 12);

    const updatedUser = await db.orm.public.User.where({
      id: user.id,
    }).update({
      passwordHash: newPasswordHash,
    });

    if (!updatedUser) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_PASSWORD_CHANGE_FAILED,
          '비밀번호 변경에 실패했습니다.',
        ),
      );
    }

    return {
      message: '비밀번호가 변경되었습니다.',
    };
  }

  /*
   * 비밀번호 재설정 인증번호 발송
   *
   * 가입 여부가 노출되지 않도록
   * 기존과 동일한 응답 정책을 유지한다.
   */
  async sendPasswordResetCode(email: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await db.orm.public.User.first({
      email: normalizedEmail,
    });

    if (!user || user.status !== 'ACTIVE' || !user.passwordHash) {
      return {
        message: '입력한 이메일이 가입된 계정이라면 인증번호가 전송됩니다.',
      };
    }

    const code = randomInt(100000, 1000000).toString();

    const codeHash = await bcrypt.hash(code, 10);

    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await db.orm.public.PasswordReset.upsert({
      create: {
        email: normalizedEmail,

        codeHash,

        expiresAt,

        attemptCount: 0,

        verifiedAt: null,

        resetTokenHash: null,

        resetTokenExpiresAt: null,
      },

      update: {
        codeHash,

        expiresAt,

        attemptCount: 0,

        verifiedAt: null,

        resetTokenHash: null,

        resetTokenExpiresAt: null,
      },

      conflictOn: {
        email: normalizedEmail,
      },
    });

    await this.mailService.sendPasswordResetCode(normalizedEmail, code);

    return {
      message: '입력한 이메일이 가입된 계정이라면 인증번호가 전송됩니다.',
    };
  }

  /*
   * 비밀번호 재설정 인증번호 확인
   */
  async verifyPasswordResetCode(email: string, code: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const passwordReset = await db.orm.public.PasswordReset.first({
      email: normalizedEmail,
    });

    if (!passwordReset) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_PASSWORD_RESET_CODE_REQUIRED,
          '비밀번호 재설정 인증을 먼저 요청해주세요.',
        ),
      );
    }

    if (new Date(passwordReset.expiresAt).getTime() < Date.now()) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_VERIFICATION_CODE_EXPIRED,
          '인증번호가 만료되었습니다. 새 인증번호를 요청해주세요.',
        ),
      );
    }

    if (passwordReset.attemptCount >= 5) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_VERIFICATION_CODE_ATTEMPTS_EXCEEDED,
          '인증번호 입력 횟수를 초과했습니다. 새 인증번호를 요청해주세요.',
        ),
      );
    }

    const matches = await bcrypt.compare(code, passwordReset.codeHash);

    if (!matches) {
      await db.orm.public.PasswordReset.where({
        id: passwordReset.id,
      }).update({
        attemptCount: passwordReset.attemptCount + 1,
      });

      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_VERIFICATION_CODE_INVALID,
          '인증번호가 올바르지 않습니다.',
        ),
      );
    }

    const resetToken = randomBytes(32).toString('hex');

    const resetTokenHash = createHash('sha256')
      .update(resetToken)
      .digest('hex');

    const resetTokenExpiresAt = new Date(
      Date.now() + 15 * 60 * 1000,
    ).toISOString();

    await db.orm.public.PasswordReset.where({
      id: passwordReset.id,
    }).update({
      verifiedAt: new Date().toISOString(),

      resetTokenHash,

      resetTokenExpiresAt,
    });

    return {
      message: '비밀번호 재설정 이메일 인증이 완료되었습니다.',

      resetToken,
    };
  }

  /*
   * 비밀번호 재설정
   */
  async resetPassword(email: string, resetToken: string, newPassword: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await db.orm.public.User.first({
      email: normalizedEmail,
    });

    if (!user || user.status !== 'ACTIVE' || !user.passwordHash) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_PASSWORD_RESET_UNAVAILABLE,
          '비밀번호를 재설정할 수 없는 계정입니다.',
        ),
      );
    }

    const passwordReset = await db.orm.public.PasswordReset.first({
      email: normalizedEmail,
    });

    if (!passwordReset) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_PASSWORD_RESET_REQUIRED,
          '비밀번호 재설정 인증을 먼저 진행해주세요.',
        ),
      );
    }

    if (
      !passwordReset.verifiedAt ||
      !passwordReset.resetTokenHash ||
      !passwordReset.resetTokenExpiresAt
    ) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_PASSWORD_RESET_INCOMPLETE,
          '비밀번호 재설정 인증이 완료되지 않았습니다.',
        ),
      );
    }

    if (new Date(passwordReset.resetTokenExpiresAt).getTime() < Date.now()) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_PASSWORD_RESET_EXPIRED,
          '비밀번호 재설정 정보가 만료되었습니다. 다시 인증해주세요.',
        ),
      );
    }

    const submittedResetTokenHash = createHash('sha256')
      .update(resetToken)
      .digest('hex');

    if (submittedResetTokenHash !== passwordReset.resetTokenHash) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_PASSWORD_RESET_INVALID,
          '유효하지 않은 비밀번호 재설정 정보입니다.',
        ),
      );
    }

    const samePassword = await bcrypt.compare(newPassword, user.passwordHash);

    if (samePassword) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_NEW_PASSWORD_SAME,
          '새 비밀번호는 기존 비밀번호와 다르게 설정해주세요.',
        ),
      );
    }

    const newPasswordHash = await bcrypt.hash(newPassword, 12);

    await db.transaction(async (tx) => {
      const updatedUser = await tx.orm.public.User.where({
        id: user.id,
      }).update({
        passwordHash: newPasswordHash,
      });

      if (!updatedUser) {
        throw new BadRequestException(
          createApiError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.AUTH_PASSWORD_RESET_FAILED,
            '비밀번호 재설정에 실패했습니다.',
          ),
        );
      }

      await tx.orm.public.PasswordReset.where({
        id: passwordReset.id,
      }).delete();
    });

    return {
      message: '비밀번호가 재설정되었습니다. 새 비밀번호로 로그인해주세요.',
    };
  }

  /*
   * 회원 본인 탈퇴
   */
  async withdrawAccount(userId: number, password: string) {
    const user = await db.orm.public.User.first({
      id: userId,
    });

    if (!user) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_USER_NOT_FOUND,
          '사용자를 찾을 수 없습니다.',
        ),
      );
    }

    if (user.role === 'ADMIN') {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_WITHDRAW_ADMIN_FORBIDDEN,
          '관리자 계정은 직접 탈퇴할 수 없습니다.',
        ),
      );
    }

    if (user.status === 'DELETED') {
      throw new ForbiddenException(
        createApiError(
          HttpStatus.FORBIDDEN,
          ErrorCode.AUTH_ACCOUNT_ALREADY_DELETED,
          '이미 탈퇴 처리된 계정입니다.',
        ),
      );
    }

    if (!user.passwordHash) {
      throw new BadRequestException(
        createApiError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.AUTH_PASSWORD_REQUIRED,
          '비밀번호 확인이 필요한 계정입니다.',
        ),
      );
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);

    if (!passwordMatches) {
      throw new UnauthorizedException(
        createApiError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.AUTH_PASSWORD_INVALID,
          '비밀번호가 올바르지 않습니다.',
        ),
      );
    }

    const deletedAt = new Date().toISOString();

    const anonymizedEmail = `deleted-${user.id}-${Date.now()}@deleted.local`;

    const pendingApplications =
      await db.orm.public.InstitutionApplication.where({
        applicantId: user.id,

        status: 'PENDING',
      }).all();

    await db.transaction(async (tx) => {
      for (const application of pendingApplications) {
        await tx.orm.public.InstitutionApplication.where({
          id: application.id,
        }).update({
          status: 'REJECTED',

          reviewerId: null,

          reviewedAt: deletedAt,

          rejectionReason: '회원탈퇴로 기관 가입 신청이 종료되었습니다.',
        });
      }

      const updatedUser = await tx.orm.public.User.where({
        id: user.id,
      }).update({
        email: anonymizedEmail,

        nickname: null,

        passwordHash: null,

        googleSub: null,

        emailVerified: false,

        emailVerifiedAt: null,

        status: 'DELETED',

        suspendedAt: null,

        suspensionReason: null,

        deletedAt,
      });

      if (!updatedUser) {
        throw new BadRequestException(
          createApiError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.AUTH_WITHDRAW_FAILED,
            '회원탈퇴 처리에 실패했습니다.',
          ),
        );
      }
    });

    return {
      message: '회원탈퇴가 완료되었습니다.',
    };
  }

  /*
   * ADMIN:
   * 사용자 전체 조회 및 검색
   *
   * 관리자 전용 기능은 기존 한국어 응답을 유지한다.
   */
  async findUsersForAdmin(query: AdminUserQuery) {
    const users = await db.orm.public.User.all();

    const normalizedSearch = query.search?.trim().toLowerCase();

    let filteredUsers = users;

    if (normalizedSearch) {
      filteredUsers = filteredUsers.filter(
        (user) =>
          user.email.toLowerCase().includes(normalizedSearch) ||
          (user.nickname ?? '').toLowerCase().includes(normalizedSearch),
      );
    }

    if (query.role) {
      filteredUsers = filteredUsers.filter((user) => user.role === query.role);
    }

    if (query.status) {
      filteredUsers = filteredUsers.filter(
        (user) => user.status === query.status,
      );
    }

    filteredUsers.sort((a, b) => b.id - a.id);

    return {
      total: filteredUsers.length,

      users: filteredUsers.map((user) => this.toAdminPublicUser(user)),
    };
  }

  /*
   * ADMIN:
   * 계정 정지
   */
  async suspendUserByAdmin(adminId: number, userId: number, reason: string) {
    if (adminId === userId) {
      throw new ForbiddenException(
        '현재 로그인한 관리자 본인 계정은 정지할 수 없습니다.',
      );
    }

    const user = await db.orm.public.User.first({
      id: userId,
    });

    if (!user) {
      throw new NotFoundException('사용자를 찾을 수 없습니다.');
    }

    if (user.status === 'DELETED') {
      throw new ConflictException('이미 삭제된 계정은 정지할 수 없습니다.');
    }

    if (user.status === 'SUSPENDED') {
      throw new ConflictException('이미 정지된 계정입니다.');
    }

    const normalizedReason = reason.trim();

    if (normalizedReason.length < 2) {
      throw new BadRequestException('정지 사유를 입력해주세요.');
    }

    const updatedUser = await db.orm.public.User.where({
      id: user.id,
    }).update({
      status: 'SUSPENDED',

      suspendedAt: new Date().toISOString(),

      suspensionReason: normalizedReason,
    });

    if (!updatedUser) {
      throw new NotFoundException('정지할 사용자를 찾을 수 없습니다.');
    }

    return {
      message: '계정을 정지했습니다.',

      user: this.toAdminPublicUser(updatedUser),
    };
  }

  /*
   * ADMIN:
   * 계정 정지 해제
   */
  async activateUserByAdmin(adminId: number, userId: number) {
    if (adminId === userId) {
      throw new ForbiddenException(
        '현재 로그인한 관리자 본인 계정의 상태는 변경할 수 없습니다.',
      );
    }

    const user = await db.orm.public.User.first({
      id: userId,
    });

    if (!user) {
      throw new NotFoundException('사용자를 찾을 수 없습니다.');
    }

    if (user.status === 'DELETED') {
      throw new ConflictException('삭제된 계정은 복구할 수 없습니다.');
    }

    if (user.status !== 'SUSPENDED') {
      throw new ConflictException('정지된 계정만 정지 해제할 수 있습니다.');
    }

    const updatedUser = await db.orm.public.User.where({
      id: user.id,
    }).update({
      status: 'ACTIVE',

      suspendedAt: null,

      suspensionReason: null,
    });

    if (!updatedUser) {
      throw new NotFoundException('정지 해제할 사용자를 찾을 수 없습니다.');
    }

    return {
      message: '계정 정지를 해제했습니다.',

      user: this.toAdminPublicUser(updatedUser),
    };
  }

  /*
   * ADMIN:
   * 일반 USER를 ADMIN으로 승격
   */
  async promoteUserToAdminByAdmin(adminId: number, userId: number) {
    if (adminId === userId) {
      throw new ForbiddenException(
        '현재 로그인한 관리자 본인 계정은 승격 대상이 될 수 없습니다.',
      );
    }

    const user = await db.orm.public.User.first({
      id: userId,
    });

    if (!user) {
      throw new NotFoundException('사용자를 찾을 수 없습니다.');
    }

    if (user.status !== 'ACTIVE') {
      throw new ConflictException(
        '활성 상태의 계정만 관리자로 승격할 수 있습니다.',
      );
    }

    if (user.role === 'ADMIN') {
      throw new ConflictException('이미 관리자 계정입니다.');
    }

    if (user.role === 'INSTITUTION' || user.institutionId !== null) {
      throw new ConflictException(
        '기관 계정은 바로 관리자로 승격할 수 없습니다.',
      );
    }

    if (user.role !== 'USER') {
      throw new ConflictException(
        '일반 사용자 계정만 관리자로 승격할 수 있습니다.',
      );
    }

    if (!user.emailVerified) {
      throw new ConflictException(
        '이메일 인증이 완료된 계정만 관리자로 승격할 수 있습니다.',
      );
    }

    const pendingInstitutionApplication =
      await db.orm.public.InstitutionApplication.first({
        applicantId: user.id,

        status: 'PENDING',
      });

    if (pendingInstitutionApplication) {
      throw new ConflictException(
        '처리 중인 기관 가입 신청이 있습니다. 기관 신청을 먼저 승인 또는 거절한 뒤 관리자 승격을 진행해주세요.',
      );
    }

    const updatedUser = await db.orm.public.User.where({
      id: user.id,
    }).update({
      role: 'ADMIN',
    });

    if (!updatedUser) {
      throw new NotFoundException('관리자로 승격할 사용자를 찾을 수 없습니다.');
    }

    return {
      message: '사용자를 관리자로 승격했습니다.',

      user: this.toAdminPublicUser(updatedUser),
    };
  }

  /*
   * ADMIN:
   * 사용자 계정 삭제
   */
  async deleteUserByAdmin(adminId: number, userId: number) {
    if (adminId === userId) {
      throw new ForbiddenException(
        '현재 로그인한 관리자 본인 계정은 삭제할 수 없습니다.',
      );
    }

    const user = await db.orm.public.User.first({
      id: userId,
    });

    if (!user) {
      throw new NotFoundException('사용자를 찾을 수 없습니다.');
    }

    if (user.status === 'DELETED') {
      throw new ConflictException('이미 삭제된 계정입니다.');
    }

    const deletedAt = new Date().toISOString();

    const anonymizedEmail = `deleted-${user.id}-${Date.now()}@deleted.local`;

    const pendingApplications =
      await db.orm.public.InstitutionApplication.where({
        applicantId: user.id,

        status: 'PENDING',
      }).all();

    await db.transaction(async (tx) => {
      for (const application of pendingApplications) {
        await tx.orm.public.InstitutionApplication.where({
          id: application.id,
        }).update({
          status: 'REJECTED',

          reviewerId: adminId,

          reviewedAt: deletedAt,

          rejectionReason:
            '관리자에 의해 계정이 삭제되어 기관 가입 신청이 종료되었습니다.',
        });
      }

      const updatedUser = await tx.orm.public.User.where({
        id: user.id,
      }).update({
        email: anonymizedEmail,

        nickname: null,

        passwordHash: null,

        googleSub: null,

        emailVerified: false,

        emailVerifiedAt: null,

        status: 'DELETED',

        suspendedAt: null,

        suspensionReason: null,

        deletedAt,
      });

      if (!updatedUser) {
        throw new NotFoundException('삭제할 사용자를 찾을 수 없습니다.');
      }
    });

    return {
      message: '계정을 삭제했습니다.',
    };
  }
}
