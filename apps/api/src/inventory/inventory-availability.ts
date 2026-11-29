import { Prisma, type ProductSize } from '../generated/prisma/client';

const sizes = ['S', 'M', 'L'] as const;
const warningThreshold = 5;

export interface ProductAvailability {
  bySize: Record<ProductSize, number>;
  /** Số ly pha được khi phối hợp các size, giới hạn ở ngưỡng cảnh báo. */
  cupsUpToFive: number;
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

export function productAvailability(
  productId: string,
  inventory?: Inventory,
): ProductAvailability {
  const capacity = (size: ProductSize) => {
    // Không có DB (nhánh in-memory của unit test) coi như không giới hạn.
    if (!inventory) return warningThreshold;
    let limit = inventory.cupsBySize.get(size) ?? 0;
    for (const { amount, ingredient } of inventory.recipesByVariant.get(`${productId}:${size}`) ?? []) {
      if (amount.gt(0) && amount.mul(limit).gt(ingredient.quantity)) {
        limit = ingredient.quantity.div(amount).floor().toNumber();
      }
    }
    return Math.max(0, limit);
  };
  const bySize = { S: capacity('S'), M: capacity('M'), L: capacity('L') };
  const upperBound = Math.min(warningThreshold, bySize.S + bySize.M + bySize.L);
  if (!inventory || Math.max(...sizes.map((size) => bySize[size])) >= upperBound) {
    return { bySize, cupsUpToFive: upperBound };
  }

  // Chỉ thử phối hợp tối đa 5 ly để tính đúng khi nhiều size dùng chung nguyên liệu.
  for (let total = upperBound; total > 0; total--) {
    for (let small = 0; small <= Math.min(total, bySize.S); small++) {
      for (let medium = 0; medium <= Math.min(total - small, bySize.M); medium++) {
        const large = total - small - medium;
        if (large > bySize.L) continue;
        const quantities = { S: small, M: medium, L: large };
        const items = sizes.map((size) => ({ productId, size, qty: quantities[size] }));
        if (!inventoryShortage(inventory, items)) return { bySize, cupsUpToFive: total };
      }
    }
  }
  return { bySize, cupsUpToFive: 0 };
}
