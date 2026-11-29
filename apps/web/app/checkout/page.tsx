'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import SiteHeader from '@/components/SiteHeader';
import { useIsLoggedIn } from '@/components/AuthNav';
import {
  createOrder,
  createSePayCheckout,
  payOrder,
  fetchAvailableVouchers,
  validateVoucher,
  fetchLoyaltyPoints,
  type ApiResult,
  type AvailableVoucher,
  type VoucherValidation,
  type LoyaltyPoints,
} from '@/lib/api';
import { cartCount, cartTotal, remainingProductQuantity, toOrderItems, useCart } from '@/lib/cart';
import { formatVnd } from '@/lib/orders';
import { getToken } from '@/lib/auth';
import { useVoucherRedemption } from '@/lib/useVoucherRedemption';

type PaymentMethod = 'card' | 'sepay';

const PAYMENT_METHODS: {
  id: PaymentMethod;
  title: string;
  hint: string;
  icon: string;
  iconBg: string;
}[] = [
  { id: 'sepay', title: 'Chuyển khoản ngân hàng', hint: 'SePay — quét QR, tự xác nhận trong 2 phút', icon: '₫', iconBg: 'bg-[#006A32]' },
  { id: 'card', title: 'Thẻ ngân hàng', hint: 'Visa / Mastercard / Napas', icon: '💳', iconBg: 'bg-blue-600' },
];

const quantityButtonClass = 'size-9 rounded-lg border border-stone-200 font-bold text-[#006A32] hover:bg-green-50 disabled:opacity-50';

export default function CheckoutPage() {
  const router = useRouter();
  const { cart, isCartReady, setCart } = useCart();
  const isLoggedIn = useIsLoggedIn();
  const usedVoucherCodes = useVoucherRedemption();
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('sepay');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Voucher: chọn mã → validate trước (server) → áp vào tổng hiển thị và
  // gửi kèm khi tạo đơn (server tính lại, không tin số tiền client).
  const [voucherOptions, setVoucherOptions] = useState<ApiResult<AvailableVoucher[]> | null>(null);
  const [voucherSelection, setSelectedVoucherCode] = useState('');
  const [validatedVoucher, setVoucher] = useState<VoucherValidation | null>(null);
  const selectedVoucherCode = usedVoucherCodes.includes(voucherSelection) ? '' : voucherSelection;
  const voucher = validatedVoucher && !usedVoucherCodes.includes(validatedVoucher.code) ? validatedVoucher : null;
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [validatingVoucher, setValidatingVoucher] = useState(false);
  const voucherRequest = useRef(0);
  const [loyalty, setLoyalty] = useState<ApiResult<LoyaltyPoints> | null>(null);
  const [pointsInput, setPointsInput] = useState('0');

  useEffect(() => {
    if (isCartReady && cart.length === 0 && !isSubmitting && !errorMessage) {
      router.replace('/');
    }
  }, [isCartReady, cart.length, isSubmitting, errorMessage, router]);

  // Giỏ đổi thì bỏ cả voucher đã áp và kết quả kiểm tra đang chờ.
  useEffect(() => {
    setVoucher(null);
    setVoucherError(null);
    setValidatingVoucher(false);
    return () => { voucherRequest.current += 1; };
  }, [cart]);

  useEffect(() => {
    let active = true;
    void fetchAvailableVouchers().then((res) => {
      if (active) setVoucherOptions(res);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setLoyalty(null);
    if (!isLoggedIn) {
      setPointsInput('0');
      return;
    }

    let active = true;
    void fetchLoyaltyPoints().then((res) => {
      if (active) setLoyalty(res);
    });
    return () => { active = false; };
  }, [isLoggedIn]);

  const applyVoucher = async () => {
    if (!selectedVoucherCode || cart.length === 0 || validatingVoucher) return;
    const requestId = ++voucherRequest.current;
    setValidatingVoucher(true);
    setVoucherError(null);
    const res = await validateVoucher(selectedVoucherCode, cartTotal(cart));
    if (requestId !== voucherRequest.current) return;
    if (res.ok) {
      setVoucher(res.data);
    } else if (res.kind === 'unauthenticated') {
      goToLogin();
    } else {
      setVoucher(null);
      setVoucherError(res.message);
    }
    setValidatingVoucher(false);
  };

  // next.config bật cacheComponents: rời /checkout chỉ ẩn trang (React Activity), state cũ
  // vẫn còn khi quay lại. Trả về ban đầu khi trang bị ẩn/gỡ để lần vào sau bắt đầu sạch
  // (nếu không, isSubmitting còn true và màn hình kẹt ở "Đang xử lý thanh toán…").
  useEffect(
    () => () => {
      setIsSubmitting(false);
      setErrorMessage(null);
    },
    [],
  );

  const totalCartPrice = cartTotal(cart);

  const discountAmount =
    voucher?.discountAmount ?? 0;

  const afterVoucher = Math.max(
    0,
    totalCartPrice - discountAmount
  );

  const balance = isLoggedIn && loyalty?.ok ? loyalty.data.loyaltyPoints : null;
  const requestedPoints = Number(pointsInput);
  const orderPointsLimit = Math.floor(afterVoucher * 0.2 / 1000);
  const maxPoints = Math.min(balance ?? 0, orderPointsLimit);
  let loyaltyError: string | null = null;
  if (!Number.isSafeInteger(requestedPoints) || requestedPoints < 0) {
    loyaltyError = 'Vui lòng nhập số nguyên không âm.';
  } else if (requestedPoints > (balance ?? 0)) {
    loyaltyError = balance === null
      ? 'Chưa xác minh được số điểm thưởng.'
      : `Bạn chỉ có ${balance} điểm thưởng.`;
  } else if (requestedPoints > orderPointsLimit) {
    loyaltyError = `Đơn hàng này dùng tối đa ${orderPointsLimit} điểm sau khi áp mã giảm giá.`;
  }
  const pointsToRedeem = loyaltyError ? 0 : requestedPoints;
  const confirmDisabled = isSubmitting || validatingVoucher || Boolean(loyaltyError);
  const voucherList = voucherOptions?.ok ? voucherOptions.data : [];
  const availableVouchers = voucherList.filter(({ code }) => !usedVoucherCodes.includes(code));
  const allVouchersUsed = voucherList.length > 0 && availableVouchers.length === 0;

  const loyaltyDiscount =
    pointsToRedeem * 1000;

  const finalTotal = Math.max(
    0,
    afterVoucher - loyaltyDiscount
  );

  const handleRemoveItem = (index: number) => {
    setErrorMessage(null);
    setCart((current) => current.filter((_, i) => i !== index));
  };

  const handleQuantityChange = (index: number, change: -1 | 1) => {
    setErrorMessage(null);
    setCart((current) => current.flatMap((item, i) => {
      if (i !== index) return [item];
      if (change === 1 && remainingProductQuantity(current, item.product, item.size) === 0) return [item];
      const quantity = item.quantity + change;
      if (quantity === 0) return [];
      const unitPrice = item.totalPrice / item.quantity;
      return [{ ...item, quantity, totalPrice: unitPrice * quantity }];
    }));
  };

  function goToLogin() {
    router.push('/login?next=/checkout');
  }

  /** Lấy data từ kết quả API: 401 → sang /login (trả null), lỗi khác → throw message. */
  function unwrap<T>(res: ApiResult<T>): T | null {
    if (res.ok) return res.data;
    if (res.kind === 'unauthenticated') {
      goToLogin();
      return null;
    }
    throw new Error(res.message);
  }

  /** Giỏ đã được chốt vào đơn → dọn giỏ, mọi bước sau dựa trên đơn chứ không dựa vào giỏ. */
  function clearCart() {
    setCart([]);
    setVoucher(null);
    setSelectedVoucherCode('');
    setPointsInput('0');
  }

  const handleConfirmPayment = async () => {
    if (cart.length === 0 || confirmDisabled) return;

    // Đặt đơn cần đăng nhập: chưa có token thì chuyển sang /login rồi quay lại đây.
    if (!getToken()) {
      goToLogin();
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      // Client KHÔNG gửi giá: server tra bảng giá và tự tính unitPrice/total,
      // kèm voucherCode (nếu đã áp) để server xác nhận lần cuối.
      const orderData = unwrap(await createOrder(toOrderItems(cart), voucher?.code, pointsToRedeem));
      if (!orderData) return;

      if (paymentMethod === 'sepay') {
        // Mở phiên QR TRƯỚC khi dọn giỏ: lỗi (vd thiếu cấu hình SePay) thì giỏ còn
        // nguyên. Đơn chỉ PAID khi webhook SePay xác nhận tiền đã vào tài khoản.
        if (!unwrap(await createSePayCheckout(orderData.id, true))) return;
        clearCart();
        // Giữ isSubmitting=true cho tới khi trang thanh toán mount, tránh nháy màn giỏ rỗng.
        router.push(`/payments/sepay/${orderData.id}`);
        return;
      }

      // Thanh toán thẻ hoàn tất ngay, cần JWT và chỉ chủ đơn.
      clearCart();
      const idempotencyKey = `IDEM-${Date.now()}-${orderData.id}`;
      const payData = unwrap(await payOrder(orderData.id, paymentMethod, idempotencyKey));
      if (!payData) return;

      router.push(`/order-success?orderId=${orderData.id}&transId=${payData.transactionId}`);
    } catch (err: unknown) {
      console.error('Payment error:', err);
      const msg = err instanceof Error ? err.message : 'Có lỗi xảy ra trong quá trình thanh toán.';
      setErrorMessage(msg);
      setIsSubmitting(false);
    }
  };

  // ===== FORM XÁC NHẬN ĐƠN =====
  return (
    <div className="min-h-screen bg-[#F7F6F2] text-gray-900">
      <SiteHeader />

      <main className="max-w-5xl mx-auto px-6 py-10 space-y-6">
        <div className="text-center space-y-1">
          <span className="text-xs font-bold uppercase tracking-wider text-amber-700">THANH TOÁN AN TOÀN</span>
          <h1 className="text-3xl font-bold text-gray-900">Xác nhận đơn hàng</h1>
          <p className="text-xs text-gray-500">Kiểm tra lại món và lựa chọn phương thức thanh toán phù hợp.</p>
        </div>

        {errorMessage && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-2xl text-xs flex justify-between items-center">
            <span>⚠️ {errorMessage}</span>
            <button onClick={() => setErrorMessage(null)} className="font-bold">✕</button>
          </div>
        )}

        {cart.length === 0 ? (
          isSubmitting ? (
            // Đang tạo đơn/phiên thanh toán:
            // nếu render form thì giỏ rỗng nháy lên, dễ bị hiểu là bị "đẩy
            // về giỏ hàng" — thay bằng màn xử lý cho tới khi sang màn kế.
            <div className="bg-white p-12 rounded-3xl border border-gray-100 shadow-sm text-center space-y-4">
              <div className="w-12 h-12 mx-auto border-4 border-[#006A32] border-t-transparent rounded-full animate-spin" />
              <h2 className="text-xl font-bold text-gray-800">Đang xử lý thanh toán…</h2>
              <p className="text-xs text-gray-500">Vui lòng đợi trong giây lát, đừng tắt trang này.</p>
            </div>
          ) : isCartReady && (
            <div className="bg-white p-12 rounded-3xl border border-gray-100 shadow-sm text-center space-y-4">
              <div className="text-5xl">🛒</div>
              <h2 className="text-xl font-bold text-gray-800">Giỏ hàng của bạn chưa có món nào</h2>
              <p className="text-xs text-gray-500">Hãy quay lại menu để chọn món nước yêu thích nhé!</p>
              <button
                onClick={() => router.push('/')}
                className="bg-[#006A32] text-white px-6 py-3 rounded-2xl font-bold text-sm shadow hover:bg-[#005227] transition"
              >
                Về Menu đặt món ›
              </button>
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
            {/* Cột trái: Danh sách món trong giỏ */}
            <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm space-y-6">
              <div className="flex justify-between items-center border-b pb-4">
                <h2 className="text-lg font-bold">Đơn hàng của bạn</h2>
                <span className="text-xs bg-gray-100 px-2.5 py-1 rounded-full font-semibold">{cartCount(cart)} món</span>
              </div>

              <div className="space-y-4 max-h-[400px] overflow-y-auto pr-1">
                {cart.map((item, index) => (
                  <div key={item.id} className="flex flex-wrap items-start gap-3 border-b border-gray-50 pb-4">
                    <img src={item.product.image} alt={item.product.name} className="size-16 shrink-0 rounded-2xl object-cover bg-gray-100" />
                    <div className="min-w-0 flex-1 basis-28">
                      <h4 className="font-bold text-sm">{item.product.name}</h4>
                      <p className="text-xs text-gray-400">
                        Size {item.size} {(item.toppings ?? []).map((topping) => `+ ${topping.name}`).join(' ')}
                      </p>
                      {item.note && <p className="text-[11px] text-amber-600 italic">Ghi chú: {item.note}</p>}
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Giảm số lượng ${item.product.name}, size ${item.size}`}
                            onClick={() => handleQuantityChange(index, -1)}
                            disabled={isSubmitting}
                            className={quantityButtonClass}
                          >
                            −
                          </button>
                          <span aria-live="polite" className="min-w-5 text-center text-sm font-semibold tabular-nums">{item.quantity}</span>
                          <button
                            type="button"
                            aria-label={`Tăng số lượng ${item.product.name}, size ${item.size}`}
                            onClick={() => handleQuantityChange(index, 1)}
                            disabled={isSubmitting || remainingProductQuantity(cart, item.product, item.size) === 0}
                            className={quantityButtonClass}
                          >
                            +
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(index)}
                          disabled={isSubmitting}
                          className="min-h-9 text-xs text-red-700 underline hover:text-red-800 disabled:opacity-50"
                        >
                          Xóa món
                        </button>
                      </div>
                    </div>
                    <span className="ml-auto shrink-0 font-bold text-sm text-[#006A32]">{formatVnd(item.totalPrice)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Cột phải: Thanh toán */}
            <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm space-y-6">
              <h2 className="text-lg font-bold border-b pb-4">Tóm tắt đơn hàng</h2>

              {/* Voucher */}
              <div className="space-y-2">
                <label htmlFor="checkout-voucher" className="text-xs font-bold uppercase text-gray-600 block">Mã giảm giá</label>
                <div className="flex gap-2">
                  <select
                    id="checkout-voucher"
                    value={selectedVoucherCode}
                    disabled={validatingVoucher || isSubmitting || availableVouchers.length === 0}
                    onChange={(e) => {
                      setSelectedVoucherCode(e.target.value);
                      setVoucher(null);
                      setVoucherError(null);
                    }}
                    className={`min-w-0 flex-1 truncate rounded-xl border px-3 py-2.5 text-sm focus-visible:outline-[#006A32] ${allVouchersUsed ? 'border-stone-300 bg-stone-100 font-semibold text-stone-700' : 'border-gray-200 bg-white disabled:bg-gray-50'}`}
                  >
                    <option value="">
                      {allVouchersUsed ? '' : voucherOptions === null ? 'Đang tải mã giảm giá…' : availableVouchers.length ? 'Không áp dụng mã' : 'Không có mã để chọn'}
                    </option>
                    {availableVouchers.map(({ code, name }) => (
                      <option key={code} value={code}>{code} — {name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={applyVoucher}
                    disabled={validatingVoucher || isSubmitting || !selectedVoucherCode || Boolean(voucher)}
                    className={`shrink-0 rounded-xl border px-4 py-2.5 text-sm font-bold transition ${allVouchersUsed ? 'border-stone-300 bg-stone-100 text-stone-600' : 'border-[#006A32]/40 text-[#006A32] hover:bg-[#006A32]/5 disabled:opacity-50'}`}
                  >
                    {validatingVoucher ? 'Đang kiểm tra…' : 'Áp dụng'}
                  </button>
                </div>
                {voucherOptions?.ok === false && (
                  <p role="status" className="text-xs text-red-700">Không thể tải danh sách mã giảm giá. Bạn có thể tải lại trang để thử lại.</p>
                )}
                {voucherError && (
                  <p role="alert" className="text-[11px] text-red-600">⚠️ {voucherError}</p>
                )}
                {voucher && (
                  <p className="text-[11px] text-emerald-700">
                    ✓ Đã áp dụng <span className="font-bold">{voucher.code}</span> — giảm {formatVnd(voucher.discountAmount)}
                  </p>
                )}
              </div>
              {/* Đổi điểm thưởng */}
              <div className="space-y-3 rounded-2xl border border-[#006A32]/20 p-4">

                <div>
                  <h3 className="font-bold text-sm text-[#006A32]">
                    Điểm thưởng Phúc Long
                  </h3>

                  <p className="text-xs text-gray-500 mt-1">
                    {balance !== null ? `Số điểm hiện có: ${balance} điểm` : !isLoggedIn ? 'Đăng nhập để sử dụng điểm thưởng.' : loyalty === null ? 'Đang tải số điểm hiện có…' : 'Không thể tải số điểm hiện có.'}
                  </p>
                </div>

                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    max={maxPoints}
                    step={1}
                    aria-label="Số điểm muốn đổi"
                    aria-invalid={Boolean(loyaltyError)}
                    aria-describedby={loyaltyError ? 'checkout-points-error' : undefined}
                    disabled={balance === null || isSubmitting}
                    value={pointsInput}
                    onChange={(e) => setPointsInput(e.target.value)}
                    placeholder="Nhập số điểm muốn đổi"
                    className="min-w-0 flex-1 px-4 py-2.5 text-sm rounded-xl border border-gray-200 aria-invalid:border-red-600 disabled:bg-gray-50"
                  />

                  <button
                    type="button"
                    onClick={() => setPointsInput(String(maxPoints))}
                    disabled={balance === null || isSubmitting}
                    className="shrink-0 px-4 rounded-xl bg-[#006A32] text-white text-xs font-bold disabled:opacity-50"
                  >
                    Tối đa
                  </button>
                </div>

                <p className="text-xs text-gray-500">
                  10.000đ = 1 điểm tích lũy.
                  1 điểm = 1.000đ giảm giá.
                </p>

                {loyaltyError && (
                  <p id="checkout-points-error" role="alert" className="text-xs text-red-700">
                    {loyaltyError}
                  </p>
                )}

                <div className="flex justify-between text-sm text-emerald-700">
                  <span>Tiền giảm từ điểm</span>
                  <strong>
                    -{loyaltyDiscount.toLocaleString('vi-VN')}đ
                  </strong>
                </div>

              </div>

              <fieldset className="min-w-0 space-y-2">
                <legend className="mb-2 text-xs font-bold uppercase text-gray-600">Phương thức thanh toán</legend>

                {PAYMENT_METHODS.map((m) => (
                  <label
                    key={m.id}
                    className={`p-4 rounded-2xl border cursor-pointer flex items-center justify-between transition ${paymentMethod === m.id ? 'border-[#006A32] bg-[#006A32]/5' : 'border-gray-200'
                      }`}
                  >
                    <span className="flex items-center gap-3">
                      <span aria-hidden="true" className={`w-8 h-8 shrink-0 ${m.iconBg} rounded-lg flex items-center justify-center text-white font-bold text-xs`}>{m.icon}</span>
                      <span>
                        <span id={`payment-method-${m.id}`} className="block font-bold text-xs">{m.title}</span>
                        <span className="block text-[10px] text-gray-600">{m.hint}</span>
                      </span>
                    </span>
                    <input
                      type="radio"
                      name="payment-method"
                      checked={paymentMethod === m.id}
                      onChange={() => setPaymentMethod(m.id)}
                      disabled={isSubmitting}
                      aria-labelledby={`payment-method-${m.id}`}
                      className="ml-2 shrink-0 accent-[#006A32]"
                    />
                  </label>
                ))}
              </fieldset>

              <div className="space-y-2 text-xs border-t pt-4">
                <div className="flex justify-between text-gray-500">
                  <span>Tạm tính</span>
                  <span>{formatVnd(totalCartPrice)}</span>
                </div>
                {voucher && discountAmount > 0 && (
                  <div className="flex justify-between text-emerald-700 font-semibold">
                    <span>Giảm giá ({voucher.code})</span>
                    <span>-{formatVnd(discountAmount)}</span>
                  </div>
                )}
                {loyaltyDiscount > 0 && (
                  <div className="flex justify-between text-emerald-700 font-semibold">
                    <span>Đổi {pointsToRedeem} điểm</span>
                    <span>-{loyaltyDiscount.toLocaleString('vi-VN')}đ</span>
                  </div>
                )}
                <div className="flex justify-between text-gray-500">
                  <span>Phí dịch vụ</span>
                  <span>0₫</span>
                </div>
                <div className="flex justify-between font-bold text-base text-gray-900 pt-2 border-t">
                  <span>Tổng cộng</span>
                  <span className="text-[#006A32] text-xl font-extrabold">{formatVnd(finalTotal)}</span>
                </div>
              </div>

              <button
                onClick={handleConfirmPayment}
                disabled={confirmDisabled}
                className={`w-full py-3.5 rounded-2xl font-bold shadow-lg transition flex justify-center items-center space-x-2 text-white ${confirmDisabled ? 'bg-stone-400 cursor-not-allowed' : 'bg-[#006A32] hover:bg-[#005227]'
                  }`}
              >
                <span>{isSubmitting ? 'Đang xử lý thanh toán...' : `Xác nhận trả ${formatVnd(finalTotal)}`}</span>
                {!isSubmitting && <span>›</span>}
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
