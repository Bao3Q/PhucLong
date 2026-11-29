'use client';

import React, { useState } from 'react';
import { addToCart, cartItemId, remainingProductQuantity, useCart, type CartItem } from '@/lib/cart';
import { Product, ProductOption } from '@/app/types';

interface ProductModalProps {
  onClose: () => void;
  product: Product;
}

const sizes = ['S', 'M', 'L'] as const;

export default function ProductModal({ onClose, product }: ProductModalProps) {
  const { cart, setCart } = useCart();
  const availableQuantity = (size: CartItem['size']) => remainingProductQuantity(cart, product, size);
  const [size, setSize] = useState(() => sizes.find((option) => availableQuantity(option) > 0) ?? 'S');
  const [selectedToppings, setSelectedToppings] = useState<ProductOption[]>([]);
  const [note, setNote] = useState('');
  const [quantity, setQuantity] = useState(1);
  const maxQuantity = availableQuantity(size);

  // Giá hiển thị đọc từ bảng size do API trả về (khớp SIZE_SURCHARGE phía server),
  // có fallback đúng bằng hằng số cũ nếu API không gửi sizes.
  const sizePriceDelta = (key: 'S' | 'M' | 'L') => {
    const option = product.sizes?.find((s) => s.name.startsWith(`Size ${key}`));
    return option?.price ?? (key === 'M' ? 5000 : key === 'L' ? 10000 : 0);
  };

  const toppingTotal = selectedToppings.reduce((total, topping) => total + topping.price, 0);
  const unitPrice = product.basePrice + sizePriceDelta(size) + toppingTotal;
  const totalPrice = unitPrice * quantity;

  const handleConfirm = () => {
    if (quantity > maxQuantity) return;
    const item: CartItem = {
      id: cartItemId(product.id, size, selectedToppings),
      product,
      size,
      toppings: selectedToppings,
      note,
      quantity,
      totalPrice,
    };
    setCart((current) => quantity <= remainingProductQuantity(current, product, size)
      ? addToCart(current, item)
      : current);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-3xl max-w-3xl w-full overflow-hidden shadow-2xl flex flex-col md:flex-row relative">
        <button 
          onClick={onClose} 
          className="absolute top-4 right-4 z-10 w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-200 transition"
        >
          ✕
        </button>

        <div className="md:w-1/2 h-64 md:h-auto relative bg-gray-50">
          <img src={product.image} alt={product.name} className="w-full h-full object-cover" />
        </div>

        <div className="md:w-1/2 p-6 flex flex-col justify-between space-y-4 max-h-[85vh] overflow-y-auto">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-amber-700">PHÚC LONG SIGNATURE</span>
            <h2 className="text-2xl font-bold text-gray-900 mt-1">{product.name}</h2>
            <div className="text-[#006A32] font-bold text-xl mt-1">
              {product.basePrice.toLocaleString('vi-VN')}₫
            </div>
            <p className="text-xs text-gray-500 mt-1">{product.description}</p>

            {/* Chọn Size mới */}
            <div className="mt-4">
              <label className="block text-xs font-bold uppercase text-gray-600 mb-2">
                Chọn kích cỡ <span className="text-amber-600 font-normal">BẮT BUỘC</span>
              </label>
              <div className="grid grid-cols-3 gap-2">
                {sizes.map((option) => {
                  const limit = availableQuantity(option);
                  return (
                    <button
                      key={option}
                      type="button"
                      disabled={limit === 0}
                      aria-pressed={size === option}
                      onClick={() => {
                        setSize(option);
                        setQuantity((current) => Math.min(current, limit));
                      }}
                      className={`p-3 rounded-xl border text-center transition ${
                        limit === 0
                          ? 'border-gray-200 bg-gray-100 text-gray-500 cursor-not-allowed'
                          : size === option
                            ? 'border-[#006A32] bg-[#006A32]/5 text-[#006A32] font-bold'
                            : 'border-gray-200 hover:border-gray-300 text-gray-700'
                      }`}
                    >
                      <div className="text-sm font-semibold">{option}</div>
                      <div className="text-[10px] text-gray-500 mt-0.5">
                        {limit === 0 ? 'Không còn' : option === 'S' ? 'Giá gốc' : `+${sizePriceDelta(option).toLocaleString('vi-VN')}đ`}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Topping */}
            <div className="mt-4">
              <label className="block text-xs font-bold uppercase text-gray-600 mb-2">
                Topping <span className="text-gray-400 font-normal">Có thể chọn nhiều</span>
              </label>
              <div className="space-y-2">
                {product.toppings?.length ? product.toppings.map((topping) => {
                  const isSelected = selectedToppings.some(({ id }) => id === topping.id);
                  return (
                    <label key={topping.id} className="flex items-center justify-between p-3 rounded-xl border border-gray-200 cursor-pointer hover:bg-gray-50">
                      <div className="flex items-center space-x-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => setSelectedToppings((current) =>
                            e.target.checked
                              ? [...current, topping]
                              : current.filter(({ id }) => id !== topping.id)
                          )}
                          className="w-4 h-4 text-[#006A32] rounded focus:ring-[#006A32]"
                        />
                        <span className="text-sm font-medium text-gray-800">{topping.name}</span>
                      </div>
                      <span className="text-xs text-gray-500">
                        +{topping.price.toLocaleString('vi-VN')}đ
                      </span>
                    </label>
                  );
                }) : <p className="text-sm text-gray-500">Món này chưa có topping.</p>}
              </div>
            </div>

            {/* Ghi chú */}
            <div className="mt-4">
              <label className="block text-xs font-bold uppercase text-gray-600 mb-2">Ghi chú cho cửa hàng</label>
              <input 
                type="text" 
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ví dụ: ít ngọt, không dùng ống hút..." 
                className="w-full px-4 py-2.5 text-sm rounded-xl border border-gray-200 focus:outline-none focus:border-[#006A32]"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-gray-100 flex items-center space-x-4">
            <div className="flex items-center border border-gray-200 rounded-xl px-3 py-2 space-x-3">
              <button type="button" aria-label="Giảm số lượng" disabled={quantity <= 1} onClick={() => setQuantity((current) => Math.max(1, current - 1))} className="text-gray-500 font-bold enabled:hover:text-black disabled:opacity-50">−</button>
              <span className="font-bold text-sm w-4 text-center">{quantity}</span>
              <button type="button" aria-label="Tăng số lượng" disabled={quantity >= maxQuantity} onClick={() => setQuantity((current) => Math.min(maxQuantity, current + 1))} className="text-gray-500 font-bold enabled:hover:text-black disabled:opacity-50">+</button>
            </div>

            <button
              type="button"
              onClick={handleConfirm}
              disabled={quantity > maxQuantity}
              className="flex-1 bg-[#006A32] text-white py-3 px-6 rounded-xl font-bold flex justify-between items-center enabled:hover:bg-[#005227] transition shadow-lg shadow-[#006A32]/20 disabled:bg-gray-500 disabled:shadow-none"
            >
              <span>Thêm vào giỏ</span>
              <span>{totalPrice.toLocaleString('vi-VN')}₫</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
