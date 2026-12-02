import { IsOptional, IsString, MaxLength } from 'class-validator';

export class SaveChallengeTranslationDto {
  /*
   * undefined: 기존 번역 유지
   * null 또는 빈 문자열: 기존 번역 제거
   * 문자열: 기관 직접 번역으로 저장
   */

  @IsOptional()
  @IsString()
  @MaxLength(300)
  title?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  region?: string | null;
}
