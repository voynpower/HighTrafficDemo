import { IsEnum, IsInt, Max, Min } from 'class-validator';
import { ConcurrencyStrategy, SimulateCouponRequest } from '@lab/shared';

// @lab/shared의 SimulateCouponRequest 인터페이스를 구현해 프론트-백엔드 타입 100% 일치 보장
export class SimulateCouponDto implements SimulateCouponRequest {
  // 5가지 ConcurrencyStrategy Enum 값 중 하나만 허용
  @IsEnum(ConcurrencyStrategy)
  strategy!: ConcurrencyStrategy;

  // 동시 요청을 보낼 가상 유저 수 (최소 10명 ~ 최대 2,000명 제한으로 서버 보호)
  @IsInt()
  @Min(10)
  @Max(2000)
  totalUsers: number = 1000;

  // 초기 쿠폰 재고 수량 (최소 10장 ~ 최대 500장)
  @IsInt()
  @Min(10)
  @Max(500)
  stockCount: number = 100;
}
