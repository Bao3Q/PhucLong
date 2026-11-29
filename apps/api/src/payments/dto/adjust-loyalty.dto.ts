import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/** POST /payments/loyalty/admin/adjust — ADMIN cộng/trừ điểm cho khách. */
export class AdjustLoyaltyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  userId: string;

  // Số dương để cộng, số âm để trừ; kiểm tra khác 0 nằm ở service.
  @IsInt()
  points: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;
}
