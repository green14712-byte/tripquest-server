import { IsOptional, IsString, MaxLength } from 'class-validator';

export class SaveBadgeTranslationDto {
  /*
   * 배지 이름 번역
   *
   * undefined: 기존 번역 유지
   * null 또는 빈 문자열: 번역 제거
   * 문자열: MANUAL 번역으로 저장
   */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  name?: string | null;

  /*
   * 배지 설명 번역
   */
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string | null;
}
