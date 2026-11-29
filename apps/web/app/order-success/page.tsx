'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { StatusBadge } from '@/components/OrderHeader';
import { fetchOrder, isPaidOrderStatus, statusInfo, type ApiResult, type Order } from '@/lib/orders';

function OrderSuccessContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const orderId = searchParams.get('orderId') ?? '';
  const transId = searchParams.get('transId');
  const validOrderId = /^\d+$/.test(orderId);

  const [lookup, setLookup] = useState<{ orderId: string; result: ApiResult<Order> } | null>(null);

  useEffect(() => {
    if (!validOrderId) return;
    let cancelled = false;
    void fetchOrder(orderId).then((result) => {
      if (!cancelled) setLookup({ orderId, result });
    });
    return () => {
      cancelled = true;
    };
  }, [orderId, validOrderId]);

  const result = lookup?.orderId === orderId ? lookup.result : null;
  const order = result?.ok ? result.data : null;
  const status = order?.status;
  const paymentConfirmed = isPaidOrderStatus(status);

  return (
    <div className="bg-white p-8 md:p-12 rounded-3xl border border-stone-200/80 shadow-xl max-w-md w-full text-center space-y-6">
      {paymentConfirmed && (
        <div aria-hidden="true" className="w-20 h-20 bg-emerald-50 text-[#006A32] rounded-full flex items-center justify-center text-4xl mx-auto shadow-inner">
          ✓
        </div>
      )}

      <div className="space-y-2">
        {paymentConfirmed && (
          <span className="text-[10px] font-black uppercase tracking-widest text-[#006A32] bg-emerald-50 px-3 py-1 rounded-full">
            GIAO DỊCH THÀNH CÔNG
          </span>
        )}
        <h1 className="text-2xl font-black text-stone-900">
          {paymentConfirmed ? 'Đặt Hàng Thành Công!' : 'Thông tin đơn hàng'}
        </h1>
        {paymentConfirmed && <p className="text-xs text-stone-500">Cảm ơn bạn đã lựa chọn Phúc Long.</p>}
      </div>

      <div className="bg-stone-50 rounded-2xl p-4 text-left space-y-2.5 border border-stone-200/60 text-xs">
        <div className="flex justify-between">
          <span className="text-stone-400">Mã đơn hàng:</span>
          <span className="font-extrabold text-stone-900">{order?.code ?? (validOrderId ? `#${orderId}` : '—')}</span>
        </div>
        {transId && (
          <div className="flex justify-between gap-3">
            <span className="text-stone-400">Mã giao dịch:</span>
            <span className="min-w-0 break-all text-right font-semibold text-stone-700">{transId}</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-3" role="status">
          <span className="text-stone-600">Trạng thái đơn:</span>
          {status ? <StatusBadge {...statusInfo(status)} /> : (
            <span className="text-right font-semibold text-stone-600">
              {validOrderId && result === null ? 'Đang tải…' : 'Không thể tải trạng thái'}
            </span>
          )}
        </div>
      </div>

      {/* Task 9: xem trạng thái thật của đơn và lịch sử đơn */}
      {validOrderId && (
        <button
          onClick={() => router.push(`/orders/${orderId}`)}
          className="w-full border border-[#006A32] text-[#006A32] hover:bg-emerald-50 py-3.5 rounded-2xl font-bold text-sm transition-all"
        >
          Xem chi tiết đơn #{orderId}
        </button>
      )}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => router.push('/orders')}
          className="w-full border border-stone-300 hover:bg-stone-50 py-3.5 rounded-2xl font-bold text-sm transition-all"
        >
          Lịch sử đơn
        </button>
        <button
          onClick={() => router.push('/')}
          className="w-full bg-[#006A32] hover:bg-[#005227] text-white py-3.5 rounded-2xl font-bold text-sm shadow-lg shadow-[#006A32]/25 active:scale-95 transition-all"
        >
          Tiếp tục đặt món
        </button>
      </div>
    </div>
  );
}

export default function OrderSuccessPage() {
  return (
    <div className="min-h-screen bg-[#F7F6F2] flex items-center justify-center p-6">
      <Suspense fallback={<div className="text-stone-500 font-bold">Đang tải...</div>}>
        <OrderSuccessContent />
      </Suspense>
    </div>
  );
}
