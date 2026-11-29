import { BadRequestException, ConflictException, Inject, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePromotionDto } from './dto/create-promotion.dto';
import { UpdatePromotionDto } from './dto/update-promotion.dto';

export class VoucherAlreadyUsedException extends BadRequestException {
  constructor(code: string) {
    super(`Bạn đã sử dụng mã "${code}".`);
  }
}

/** Row Promotion rút gọn cho việc tính giảm giá. */
export interface PromotionView {
  code: string;
  discountType: 'PERCENT' | 'FIXED';
  discountValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  usageLimit: number | null;
  usedCount: number;
  isActive: boolean;
  startsAt: Date;
  endsAt: Date | null;
}

/**
 * Voucher dự phòng cho nhánh in-memory (unit test không có DB) — khớp seed
 * WELCOME10 trong migration 20261113100000 và prisma/schema.sql.
 */
export const FALLBACK_VOUCHERS: Record<string, PromotionView> = {
  WELCOME10: {
    code: 'WELCOME10',
    discountType: 'PERCENT',
    discountValue: 10,
    maxDiscountAmount: 20000,
    minOrderAmount: 50000,
    usageLimit: 1000,
    usedCount: 0,
    isActive: true,
    startsAt: new Date(0),
    endsAt: null,
  },
};

export interface PromotionResult {
  code: string;
  discountAmount: number;
  total: number;
}

@Injectable()
export class PromotionsService {
  constructor(
    @Optional() @Inject(PrismaService) private readonly prisma?: PrismaService | null,
  ) {}

  async listUsedVoucherCodes(userId: string): Promise<string[]> {
    const orders = await this.prisma?.order.findMany({
      where: { userId, voucherCode: { not: null } },
      distinct: ['voucherCode'],
      select: { voucherCode: true },
    });
    return orders?.flatMap(({ voucherCode }) => voucherCode ? [voucherCode] : []) ?? [];
  }

  /**
   * Kiểm tra voucher và tính giảm giá. Hết hạn/hết lượt/đơn quá nhỏ → BadRequest
   * với lý do tiếng Việt để UI hiện thẳng cho khách. Với tx (dùng trong
   * transaction tạo đơn) thì đọc dòng dữ liệu mới nhất trong transaction đó.
   */
  async validatePromotion(
    code: string,
    subtotal: number,
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<PromotionResult> {
    const normalized = code.trim().toUpperCase();
    const client: Prisma.TransactionClient | PrismaService | null =
      tx ?? this.prisma ?? null;

    let promo: PromotionView | undefined;
    if (client) {
      promo = (await client.promotion.findUnique({
        where: { code: normalized },
      })) ?? undefined;
    } else {
      promo = FALLBACK_VOUCHERS[normalized];
    }

    if (!promo) {
      throw new BadRequestException(`Mã giảm giá "${normalized}" không tồn tại`);
    }
    if (await client?.order.findFirst({
      where: { userId, voucherCode: normalized },
      select: { id: true },
    })) {
      throw new VoucherAlreadyUsedException(normalized);
    }
    if (!promo.isActive) {
      throw new BadRequestException(`Mã giảm giá "${normalized}" không còn hiệu lực`);
    }
    const now = new Date();
    if (promo.startsAt && promo.startsAt.getTime() > now.getTime()) {
      throw new BadRequestException(`Mã "${normalized}" chưa đến ngày áp dụng`);
    }
    if (promo.endsAt && promo.endsAt.getTime() < now.getTime()) {
      throw new BadRequestException(`Mã "${normalized}" đã hết hạn sử dụng`);
    }
    if (promo.usageLimit !== null && promo.usedCount >= promo.usageLimit) {
      throw new BadRequestException(`Mã "${normalized}" đã hết lượt sử dụng`);
    }
    if (subtotal < promo.minOrderAmount) {
      throw new BadRequestException(
        `Mã "${normalized}" áp dụng cho đơn từ ${promo.minOrderAmount.toLocaleString('vi-VN')}đ`,
      );
    }

    const discountAmount =
      promo.discountType === 'PERCENT'
        ? Math.min(
            promo.maxDiscountAmount ?? Number.MAX_SAFE_INTEGER,
            Math.round((subtotal * promo.discountValue) / 100),
          )
        : Math.min(promo.discountValue, subtotal);

    const total = Math.max(0, subtotal - Math.min(discountAmount, subtotal));
    return { code: normalized, discountAmount, total };
  }

  /** Endpoint POST /promotions/validate — chỉ xem trước, không tiêu lượt dùng. */
  async validate(code: string, subtotal: number, userId: string): Promise<PromotionResult> {
    return this.validatePromotion(code, subtotal, userId);
  }

  // Lấy danh sách voucher còn hiệu lực
  async listAvailable() {
    if (!this.prisma) return [];

    const now = new Date();

    const promotions = await this.prisma.promotion.findMany({
      where: {
        isActive: true,
        startsAt: { lte: now },
        OR: [
          { endsAt: null },
          { endsAt: { gte: now } },
        ],
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return promotions.filter(
      (item) =>
        item.usageLimit === null ||
        item.usedCount < item.usageLimit
    );
  }

  // Admin xem toàn bộ voucher
  async listForAdmin() {
    if (!this.prisma) return [];

    return this.prisma.promotion.findMany({
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  // Thêm voucher
  async createPromotion(dto: CreatePromotionDto) {
    if (!this.prisma) {
      throw new BadRequestException('Database chưa kết nối');
    }

    const code = dto.code.trim().toUpperCase();

    if (
      dto.discountType === 'PERCENT' &&
      dto.discountValue > 100
    ) {
      throw new BadRequestException(
        'Phần trăm giảm giá không được vượt quá 100%'
      );
    }

    if (
      dto.endsAt &&
      new Date(dto.endsAt) < new Date(dto.startsAt)
    ) {
      throw new BadRequestException(
        'Ngày kết thúc phải sau ngày bắt đầu'
      );
    }

    return this.prisma.promotion.create({
      data: {
        ...dto,
        code,
        startsAt: new Date(dto.startsAt),
        endsAt: dto.endsAt
          ? new Date(dto.endsAt)
          : null,
      },
    }).catch((error: unknown) => rethrowDuplicateCode(error, code));
  }

  // Sửa voucher
  async updatePromotion(id: number, dto: UpdatePromotionDto) {
    if (!this.prisma) {
      throw new BadRequestException('Database chưa kết nối');
    }

    const current = await this.prisma.promotion.findUnique({
      where: { id },
    });

    if (!current) {
      throw new BadRequestException('Voucher không tồn tại');
    }

    const discountType =
      dto.discountType ?? current.discountType;

    const discountValue =
      dto.discountValue ?? current.discountValue;

    if (
      discountType === 'PERCENT' &&
      discountValue > 100
    ) {
      throw new BadRequestException(
        'Phần trăm giảm giá không được vượt quá 100%'
      );
    }

    const startsAt = dto.startsAt
      ? new Date(dto.startsAt)
      : current.startsAt;

    const endsAt = dto.endsAt !== undefined
      ? (dto.endsAt ? new Date(dto.endsAt) : null)
      : current.endsAt;

    if (endsAt && endsAt < startsAt) {
      throw new BadRequestException(
        'Ngày kết thúc phải sau ngày bắt đầu'
      );
    }

    return this.prisma.promotion.update({
      where: { id },
      data: {
        ...dto,
        code: dto.code?.trim().toUpperCase(),
        startsAt,
        endsAt,
      },
    }).catch((error: unknown) => rethrowDuplicateCode(error, dto.code?.trim().toUpperCase()));
  }
}

/** Mã voucher là unique: báo 409 dễ hiểu thay vì để lỗi Prisma P2002 thành 500. */
function rethrowDuplicateCode(error: unknown, code?: string): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    throw new ConflictException(`Mã voucher "${code ?? ''}" đã tồn tại`);
  }
  throw error;
}
