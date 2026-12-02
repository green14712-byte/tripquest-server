import { HttpStatus } from '@nestjs/common';

import type { ErrorCodeValue } from './error-codes';

export type ApiErrorDetails = Record<string, string | number | boolean | null>;

export type ApiErrorResponse = {
  statusCode: number;

  code: ErrorCodeValue;

  message: string;

  error: string;

  details?: ApiErrorDetails;
};

/*
 * HTTP 상태 코드별 기본 오류 이름
 *
 * NestJS의 기존 오류 응답 형식을 유지하기 위해 사용한다.
 */
function getHttpErrorName(statusCode: number): string {
  switch (statusCode) {
    case HttpStatus.BAD_REQUEST:
      return 'Bad Request';

    case HttpStatus.UNAUTHORIZED:
      return 'Unauthorized';

    case HttpStatus.FORBIDDEN:
      return 'Forbidden';

    case HttpStatus.NOT_FOUND:
      return 'Not Found';

    case HttpStatus.CONFLICT:
      return 'Conflict';

    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'Unprocessable Entity';

    case HttpStatus.TOO_MANY_REQUESTS:
      return 'Too Many Requests';

    case HttpStatus.INTERNAL_SERVER_ERROR:
      return 'Internal Server Error';

    default:
      return 'Error';
  }
}

/*
 * 다국어 처리를 위한 공통 API 오류 응답 생성
 *
 * statusCode:
 * 기존 HTTP 오류 상태 코드
 *
 * code:
 * 프론트엔드 번역에 사용하는 고정 오류 코드
 *
 * message:
 * 기존 한국어 오류 메시지
 *
 * details:
 * 번역 메시지에 필요한 추가 데이터
 */
export function createApiError(
  statusCode: number,
  code: ErrorCodeValue,
  message: string,
  details?: ApiErrorDetails,
): ApiErrorResponse {
  return {
    statusCode,

    code,

    message,

    error: getHttpErrorName(statusCode),

    ...(details ? { details } : {}),
  };
}
