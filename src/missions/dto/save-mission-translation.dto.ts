import { IsOptional, IsString, MaxLength } from 'class-validator';

export class SaveMissionTranslationDto {
  /*
   * 미션 제목 번역
   */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  title?: string | null;

  /*
   * 미션 설명 번역
   */
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string | null;

  /*
   * 미션 장소 및 주소 번역
   */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  address?: string | null;

  /*
   * QR 설치 위치 안내 번역
   */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  qrLocationNote?: string | null;
}
