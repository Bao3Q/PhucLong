import { Prisma, type ProductSize } from '../generated/prisma/client';

const sizes = ['S', 'M', 'L'] as const;

/** Số ly mặc định mỗi size khi chưa đọc được tồn kho (nhánh in-memory của unit test). */
const unknownCapacity = 5;

export interface ProductAvailability {
  bySize: Record<ProductSize, number>;
  /** Số ly pha được khi phối hợp các size, chặn bởi tồn kho thật (không có trần cứng). */
  cupsAvailable: number;
}

type InventoryItem = { productId: string; size: ProductSize; qty: number };
type Recipe = {
  ingredientId: number;
  amount: Prisma.Decimal;
  ingredient: { name: string; quantity: Prisma.Decimal };
};

export async function readInventory(
  db: Pick<Prisma.TransactionClient, 'cup' | 'recipeItem'>,
  productIds: string[],
) {
  const [cups, recipes] = await Promise.all([
    db.cup.findMany({ select: { size: true, quantity: true } }),
    db.recipeItem.findMany({
      where: { productId: { in: productIds } },
      select: {
        productId: true,
        size: true,
        ingredientId: true,
        amount: true,
        ingredient: { select: { name: true, quantity: true } },
      },
    }),
  ]);
  const recipesByVariant = new Map<string, Recipe[]>();
  for (const recipe of recipes) {
    const key = `${recipe.productId}:${recipe.size}`;
    const variant = recipesByVariant.get(key) ?? [];
    variant.push(recipe);
    recipesByVariant.set(key, variant);
  }
  return {
    cupsBySize: new Map(cups.map(({ size, quantity }) => [size, quantity])),
    recipesByVariant,
  };
}

type Inventory = Awaited<ReturnType<typeof readInventory>>;

export function inventoryShortage(inventory: Inventory, items: InventoryItem[]): string | undefined {
  const cups = new Map<ProductSize, number>();
  const ingredients = new Map<number, { available: Recipe['ingredient']; required: Prisma.Decimal }>();
  for (const { productId, size, qty } of items) {
    if (qty === 0) continue;
    const cupCount = (cups.get(size) ?? 0) + qty;
    if (cupCount > (inventory.cupsBySize.get(size) ?? 0)) {
      return `Không đủ ly size ${size} cho số lượng đã chọn.`;
    }
    cups.set(size, cupCount);
    for (const recipe of inventory.recipesByVariant.get(`${productId}:${size}`) ?? []) {
      const required = (ingredients.get(recipe.ingredientId)?.required ?? new Prisma.Decimal(0))
        .add(recipe.amount.mul(qty));
      ingredients.set(recipe.ingredientId, { available: recipe.ingredient, required });
    }
  }
  for (const { available, required } of ingredients.values()) {
    if (required.gt(available.quantity)) {
      return `Nguyên liệu "${available.name}" không đủ cho số lượng đã chọn.`;
    }
  }
}

/**
 * Lượng 1 nguyên liệu dùng cho 1 ly theo từng size (0 = size đó không dùng).
 * Các số đã được nhân cùng một scale thành số nguyên để so sánh chính xác
 * mà không phải dùng Decimal trong vòng lặp tìm kiếm.
 */
type IngredientUsage = {
  available: number;
  amount: Record<ProductSize, number>;
};

function readUsages(inventory: Inventory, productId: string): IngredientUsage[] {
  const usages = new Map<number, { available: Prisma.Decimal; amount: Record<ProductSize, Prisma.Decimal> }>();
  for (const size of sizes) {
    for (const recipe of inventory.recipesByVariant.get(`${productId}:${size}`) ?? []) {
      const usage = usages.get(recipe.ingredientId) ?? {
        available: recipe.ingredient.quantity,
        amount: {
          S: new Prisma.Decimal(0),
          M: new Prisma.Decimal(0),
          L: new Prisma.Decimal(0),
        },
      };
      usage.amount[size] = usage.amount[size].add(recipe.amount);
      usages.set(recipe.ingredientId, usage);
    }
  }
  return [...usages.values()].map(({ available, amount }) => {
    const scale = 10 ** Math.max(
      available.decimalPlaces(),
      ...sizes.map((size) => amount[size].decimalPlaces()),
    );
    const scaled = (value: Prisma.Decimal) => value.mul(scale).toNumber();
    return {
      available: scaled(available),
      amount: { S: scaled(amount.S), M: scaled(amount.M), L: scaled(amount.L) },
    };
  });
}

/**
 * Có pha được đúng `total` ly không (tự do phối hợp S/M/L)?
 * Chọn `small` ly size S → phần còn lại chia cho M/L. Với mỗi nguyên liệu,
 * lượng dùng là hàm bậc 1 theo số ly M nên chỉ cần giao các khoảng [min, max].
 */
function canBrew(
  usages: IngredientUsage[],
  bySize: Record<ProductSize, number>,
  total: number,
): boolean {
  const smallest = Math.max(0, total - bySize.M - bySize.L);
  const largest = Math.min(bySize.S, total);
  for (let small = smallest; small <= largest; small++) {
    const rest = total - small; // số ly M + L
    let mediumMin = Math.max(0, rest - bySize.L);
    let mediumMax = Math.min(bySize.M, rest);
    for (const { available, amount } of usages) {
      // Dùng = amount.S*small + amount.L*rest + (amount.M - amount.L)*medium
      const base = amount.S * small + amount.L * rest;
      const delta = amount.M - amount.L;
      if (delta === 0) {
        if (base > available) {
          mediumMin = mediumMax + 1;
          break;
        }
        continue;
      }
      if (delta < 0) {
        mediumMin = Math.max(mediumMin, Math.ceil((base - available) / -delta));
      } else {
        mediumMax = Math.min(mediumMax, Math.floor((available - base) / delta));
      }
      if (mediumMin > mediumMax) break;
    }
    if (mediumMin <= mediumMax) return true;
  }
  return false;
}

export function productAvailability(
  productId: string,
  inventory?: Inventory,
): ProductAvailability {
  const capacity = (size: ProductSize) => {
    // Không có DB (nhánh in-memory của unit test) thì không biết tồn kho thật.
    if (!inventory) return unknownCapacity;
    let limit = inventory.cupsBySize.get(size) ?? 0;
    for (const { amount, ingredient } of inventory.recipesByVariant.get(`${productId}:${size}`) ?? []) {
      if (amount.gt(0) && amount.mul(limit).gt(ingredient.quantity)) {
        limit = ingredient.quantity.div(amount).floor().toNumber();
      }
    }
    return Math.max(0, limit);
  };
  const bySize = { S: capacity('S'), M: capacity('M'), L: capacity('L') };
  const upperBound = bySize.S + bySize.M + bySize.L;
  if (!inventory) return { bySize, cupsAvailable: upperBound };

  // Pha được T ly thì cũng pha được T-1 ly → chặn nhị phân thay vì thử từng tổng.
  const usages = readUsages(inventory, productId);
  let low = 0;
  let high = upperBound;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (canBrew(usages, bySize, mid)) low = mid;
    else high = mid - 1;
  }
  return { bySize, cupsAvailable: low };
}
