import {
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  OnModuleInit,
} from '@nestjs/common';
import {
  DEFAULT_SIZES,
  DEFAULT_TOPPINGS,
  Product,
  SEED_PRODUCTS,
} from './products.data';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { PrismaService } from '../prisma/prisma.service';
import { productAvailability, readInventory } from '../inventory/inventory-availability';

/** Dạng rút gọn dùng để tính giá (cả DB lẫn in-memory đều trả được). */
export interface ProductPriceView {
  id: string;
  name: string;
  price: number;
}

@Injectable()
export class ProductsService implements OnModuleInit {
  /**
   * Nhánh in-memory (dùng khi không có PrismaService — unit test).
   * Copy sâu seed: mỗi instance có object riêng, không lọt sang instance khác
   * (các element của SEED_PRODUCTS được bảo vệ).
   */
  private products: Product[] = SEED_PRODUCTS.map((p) => ({
    ...p,
    sizes: p.sizes.map((s) => ({ ...s })),
    toppings: p.toppings.map((t) => ({ ...t })),
  }));

  constructor(
    @Optional() @Inject(PrismaService) private readonly prisma?: PrismaService | null,
  ) {}

  /** Seed 4 sản phẩm mẫu vào DB lúc khởi động (chỉ cập nhật thông tin hiển thị). */
  async onModuleInit(): Promise<void> {
    if (!this.prisma) return;

    for (const product of this.products) {
      await this.prisma.product.upsert({
        where: { id: product.id },
        create: {
          id: product.id,
          name: product.name,
          price: product.basePrice,
          imageUrl: product.image,
          description: product.description,
          tag: product.tag ?? null,
          category: product.category,
        },
        update: {
          name: product.name,
          price: product.basePrice,
          imageUrl: product.image,
          description: product.description,
          tag: product.tag ?? null,
          category: product.category,
        },
      });
    }
  }

  /** Map row PostgreSQL → shape API mà frontend đang dùng. */
  private toApiProduct(row: {
    id: string;
    name: string;
    price: number;
    imageUrl: string;
    description?: string | null;
    tag?: string | null;
    category?: string | null;
  }): Product {
    return {
      id: row.id,
      name: row.name,
      category: row.category ?? 'Khác',
      basePrice: row.price,
      description: row.description ?? '',
      image: row.imageUrl,
      tag: row.tag ?? null,
      sizes: DEFAULT_SIZES.map((s) => ({ ...s })),
      toppings: DEFAULT_TOPPINGS.map((t) => ({ ...t })),
    };
  }

  // Xem danh sách sản phẩm (lọc theo category nếu có).
  async findAll(category?: string): Promise<Product[]> {
    const products = this.prisma
      ? (await this.prisma.product.findMany({
        orderBy: { id: 'asc' },
      })).map((row) => this.toApiProduct(row))
      : this.products;
    const filtered = category && category !== 'Tất cả'
      ? products.filter((p) => p.category.toLowerCase() === category.toLowerCase())
      : products;
    if (filtered.length === 0) return [];
    const inventory = this.prisma
      ? await readInventory(this.prisma, filtered.map(({ id }) => id))
      : undefined;
    return filtered.map((p) => ({
      ...p, sizes: [...p.sizes], toppings: [...p.toppings],
      availability: productAvailability(p.id, inventory),
    }));
  }

  // Xem chi tiết sản phẩm.
  async findOne(id: string): Promise<Product> {
    if (this.prisma) {
      const row = await this.prisma.product.findUnique({ where: { id } });
      if (!row) {
        throw new NotFoundException(`Sản phẩm với ID ${id} không tồn tại`);
      }
      const product = this.toApiProduct(row);
      const inventory = await readInventory(this.prisma, [id]);
      return { ...product, availability: productAvailability(product.id, inventory) };
    }
    const product = this.products.find((p) => p.id === id);
    if (!product) {
      throw new NotFoundException(`Sản phẩm với ID ${id} không tồn tại`);
    }
    return {
      ...product, sizes: [...product.sizes], toppings: [...product.toppings],
      availability: productAvailability(product.id),
    };
  }

  /** Tra sản phẩm để tính giá — không throw, trả undefined nếu thiếu. */
  async findOneFromStorage(id: string): Promise<ProductPriceView | undefined> {
    if (this.prisma) {
      const row = await this.prisma.product.findUnique({ where: { id } });
      return row
        ? { id: row.id, name: row.name, price: row.price }
        : undefined;
    }
    const product = this.products.find((p) => p.id === id);
    return product
      ? { id: product.id, name: product.name, price: product.basePrice }
      : undefined;
  }

  // ADMIN: thêm sản phẩm mới.
  async create(dto: CreateProductDto): Promise<Product> {
    if (this.prisma) {
      const row = await this.prisma.product.create({
        data: {
          name: dto.name,
          price: dto.basePrice,
          imageUrl: dto.image,
          description: dto.description ?? null,
          tag: dto.tag ?? null,
          category: dto.category,
        },
      });
      return this.toApiProduct(row);
    }

    const nextId =
      this.products.reduce((max, p) => Math.max(max, Number(p.id) || 0), 0) + 1;
    const product: Product = {
      id: String(nextId),
      name: dto.name,
      category: dto.category,
      basePrice: dto.basePrice,
      description: dto.description ?? '',
      image: dto.image,
      tag: dto.tag ?? null,
      sizes: DEFAULT_SIZES.map((s) => ({ ...s })),
      toppings: DEFAULT_TOPPINGS.map((t) => ({ ...t })),
    };
    this.products = [...this.products, product];
    return { ...product, sizes: [...product.sizes], toppings: [...product.toppings] };
  }

  // ADMIN: sửa một phần sản phẩm.
  async update(id: string, dto: UpdateProductDto): Promise<Product> {
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.category !== undefined && { category: dto.category }),
      ...(dto.basePrice !== undefined && { price: dto.basePrice }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.image !== undefined && { imageUrl: dto.image }),
      ...(dto.tag !== undefined && { tag: dto.tag }),
    };

    if (this.prisma) {
      try {
        const row = await this.prisma.product.update({ where: { id }, data });
        return this.toApiProduct(row);
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'P2025'
        ) {
          throw new NotFoundException(`Sản phẩm với ID ${id} không tồn tại`);
        }
        throw error;
      }
    }

    const current = this.products.find((p) => p.id === id);
    if (!current) {
      throw new NotFoundException(`Sản phẩm với ID ${id} không tồn tại`);
    }
    const updated: Product = {
      ...current,
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.category !== undefined && { category: dto.category }),
      ...(dto.basePrice !== undefined && { basePrice: dto.basePrice }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.image !== undefined && { image: dto.image }),
      ...(dto.tag !== undefined && { tag: dto.tag }),
    };
    this.products = this.products.map((p) => (p.id === id ? updated : p));
    return { ...updated, sizes: [...updated.sizes], toppings: [...updated.toppings] };
  }
}
