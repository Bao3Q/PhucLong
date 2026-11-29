import { BadRequestException } from '@nestjs/common';
import { OrdersRepository } from './orders.repository';
import { OrdersService } from './orders.service';
import { ProductsService } from '../products/products.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OrderSize } from './dto/create-order.dto';
import { OrderStatus } from './entities/order.entity';
import type { AuthUser } from '../common/auth/auth-user.interface';

const customer: AuthUser = { id: 'u1', role: 'CUSTOMER' };
const other: AuthUser = { id: 'u2', role: 'CUSTOMER' };

const item = { productId: '1', size: OrderSize.S, qty: 1 };

describe('Order state và tồn kho (regression)', () => {
  let repo: OrdersRepository;
  let products: ProductsService;
  let orders: OrdersService;
  beforeEach(() => {
    repo = new OrdersRepository();
    products = new ProductsService();
    orders = new OrdersService(repo, products);
  });

  it('chặn bước bị bỏ qua và đi hết luồng chính PAID → PREPARING → READY → COMPLETED', async () => {
    const order = await orders.createOrder(customer, { items: [item] });
    await expect(
      orders.updateOrderStatus({ ...customer, role: 'ADMIN' }, order.id, OrderStatus.READY),
    ).rejects.toThrow(BadRequestException);
    await orders.updateStatus(order.id, OrderStatus.PAID);
    for (const status of [
      OrderStatus.PREPARING,
      OrderStatus.READY,
      OrderStatus.COMPLETED,
    ]) {
      expect(
        (await orders.updateOrderStatus({ ...customer, role: 'ADMIN' }, order.id, status)).status,
      ).toBe(status);
    }
    for (const status of [OrderStatus.PREPARING, OrderStatus.READY, OrderStatus.COMPLETED, OrderStatus.CANCELLED]) {
      await expect(
        orders.updateOrderStatus({ ...customer, role: 'ADMIN' }, order.id, status),
      ).rejects.toThrow(BadRequestException);
    }
    expect((await orders.findOne(order.id, customer)).status).toBe(
      OrderStatus.COMPLETED,
    );
  });

  it('hủy đồng thời 10 lần chỉ một lần thành công', async () => {
    const order = await orders.createOrder(customer, { items: [item] });
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        orders.updateOrderStatus(customer, order.id, OrderStatus.CANCELLED),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await orders.findOne(order.id, customer)).status).toBe(
      OrderStatus.CANCELLED,
    );
  });

  it('nhánh Prisma: thiếu nguyên liệu → 400 ngay khi tạo đơn (không đợi đến thanh toán)', async () => {
    const tx = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ id: '1', name: 'Cà Phê', price: 45000 }),
      },
      cup: { findMany: jest.fn().mockResolvedValue([{ size: 'S', quantity: 10 }]) },
      recipeItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            productId: '1',
            size: 'S',
            ingredientId: 1,
            amount: new Prisma.Decimal(15),
            ingredient: { name: 'Cà phê', quantity: new Prisma.Decimal(0) },
          },
        ]),
      },
      order: { create: jest.fn() },
    };
    const prisma = {
      $transaction: async (operation: (client: typeof tx) => Promise<unknown>) =>
        operation(tx),
    };
    orders = new OrdersService(repo, products, prisma as unknown as PrismaService);
    await expect(
      orders.createOrder(customer, { items: [item] }),
    ).rejects.toThrow('Cà phê');
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('từ chối tạo đơn khi các món cần nhiều ly cùng size hơn kho còn lại', async () => {
    const tx = {
      cup: { findMany: jest.fn().mockResolvedValue([{ size: 'S', quantity: 1 }]) },
      recipeItem: { findMany: jest.fn().mockResolvedValue([]) },
      order: { create: jest.fn() },
    };
    const prisma = { $transaction: (operation: (client: typeof tx) => Promise<unknown>) => operation(tx) };
    orders = new OrdersService(repo, products, prisma as unknown as PrismaService);
    await expect(orders.createOrder(customer, { items: [item, { ...item, productId: '2' }] }))
      .rejects.toThrow('Không đủ ly size S');
    expect(tx.order.create).not.toHaveBeenCalled();
  });
});
