import { Test, TestingModule } from '@nestjs/testing';
import { ProductsService } from './products.service';
import { NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

describe('ProductsService', () => {
  let service: ProductsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ProductsService],
    }).compile();

    service = module.get<ProductsService>(ProductsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should return all products when no category is specified', async () => {
    const products = await service.findAll();
    expect(products.length).toBeGreaterThan(0);
    expect(products[0]).toHaveProperty('name');
    expect(products[0]).toHaveProperty('basePrice');
  });

  it('should return products filtered by category', async () => {
    const products = await service.findAll('Cà Phê');
    expect(products.length).toBeGreaterThan(0);
    products.forEach((p) => {
      expect(p.category.toLowerCase()).toBe('cà phê');
    });
  });

  it('tính số ly có thể pha theo size, giới hạn bởi ly và nguyên liệu dùng chung', async () => {
    const rows = [{ id: '1' }, { id: '2' }, { id: '3' }];
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue(rows) },
      cup: { findMany: jest.fn().mockResolvedValue([
        { size: 'S', quantity: 3 }, { size: 'M', quantity: 3 },
      ]) },
      recipeItem: { findMany: jest.fn().mockResolvedValue([
        ...['S', 'M'].map((size) => ({
          productId: '1', size, ingredientId: 1, amount: new Prisma.Decimal('0.10'),
          ingredient: { name: 'Trà', quantity: new Prisma.Decimal('0.40') },
        })),
        ...['S', 'M'].map((size) => ({
          productId: '2', size, ingredientId: 1, amount: new Prisma.Decimal('0.10'),
          ingredient: { name: 'Trà', quantity: new Prisma.Decimal('0') },
        })),
      ]) },
    } as unknown as PrismaService;
    const [limited, soldOut, withoutRecipe] = await new ProductsService(prisma).findAll();
    expect(limited.availability).toEqual({ bySize: { S: 3, M: 3, L: 0 }, cupsAvailable: 4 });
    expect(soldOut.availability).toEqual({ bySize: { S: 0, M: 0, L: 0 }, cupsAvailable: 0 });
    expect(withoutRecipe.availability).toEqual({ bySize: { S: 3, M: 3, L: 0 }, cupsAvailable: 6 });
  });

  it('không còn giới hạn 5 ly: trả đúng số ly tồn kho cho phép', async () => {
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([{ id: '1' }]) },
      cup: { findMany: jest.fn().mockResolvedValue([{ size: 'S', quantity: 100 }]) },
      recipeItem: { findMany: jest.fn().mockResolvedValue([
        {
          productId: '1', size: 'S', ingredientId: 1,
          amount: new Prisma.Decimal('0.10'),
          ingredient: { name: 'Trà', quantity: new Prisma.Decimal('0.90') },
        },
      ]) },
    } as unknown as PrismaService;
    const [product] = await new ProductsService(prisma).findAll();
    expect(product.availability).toEqual({ bySize: { S: 9, M: 0, L: 0 }, cupsAvailable: 9 });
  });

  it('should return a specific product by ID (id dạng string khớp DB)', async () => {
    const product = await service.findOne('1');
    expect(product).toBeDefined();
    expect(product.id).toBe('1');
  });

  it('should throw NotFoundException if product is not found', async () => {
    await expect(service.findOne('999999')).rejects.toThrow(NotFoundException);
  });

  it('findOneFromStorage trả giá để orders tính tiền', async () => {
    const view = await service.findOneFromStorage('1');
    expect(view).toMatchObject({ id: '1', name: 'Cappuccino Espresso', price: 45000 });
    expect(await service.findOneFromStorage('khong-ton-tai')).toBeUndefined();
  });

  it('ADMIN thêm sản phẩm mới', async () => {
    const created = await service.create({
      name: 'Trà Đào Test',
      category: 'Trà Trái Cây',
      basePrice: 39000,
      image: 'https://example.com/tra-dao.jpg',
    });
    expect(created.name).toBe('Trà Đào Test');
    const found = await service.findOne(created.id);
    expect(found.name).toBe('Trà Đào Test');
  });
});
