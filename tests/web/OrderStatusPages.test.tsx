import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OrderSuccessPage from '@/app/order-success/page';
import OrderHistoryPage from '@/app/orders/page';
import SePayPaymentPage from '@/app/payments/sepay/[id]/page';
import { setToken } from '@/lib/auth';

vi.mock('@/components/SiteHeader', () => ({ default: () => null }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...await importOriginal<typeof import('next/navigation')>(),
  useParams: () => ({ id: '7' }),
  useSearchParams: () => new URLSearchParams('orderId=7&transId=TXN-CARD-7'),
}));

const paidOrder = {
  id: 7,
  code: '#7',
  status: 'PAID',
  total: 50000,
  itemCount: 1,
  createdAt: '2026-11-29T00:00:00Z',
};

function mockOrderResponse(response: Response) {
  setToken('test-token');
  vi.stubGlobal('fetch', vi.fn(async () => response.clone()));
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('ghi rõ trạng thái hiện tại trên từng đơn trong lịch sử', async () => {
  mockOrderResponse(Response.json([{ ...paidOrder, status: 'PREPARING' }]));
  render(<OrderHistoryPage />);

  const order = await screen.findByRole('button', { name: /#7/ });
  expect(within(order).getByText('Trạng thái đơn:')).toBeTruthy();
  expect(within(order).getByText('Đang pha chế')).toBeTruthy();
});

it('hiển thị trạng thái đã thanh toán sau khi API xác nhận đơn trả bằng thẻ', async () => {
  mockOrderResponse(Response.json(paidOrder));
  render(<OrderSuccessPage />);

  expect(screen.queryByText(/đã thanh toán/i)).toBeNull();
  expect(await screen.findByText('Đã thanh toán')).toBeTruthy();
});

it('thông báo khi không tải được trạng thái đơn trả bằng thẻ', async () => {
  mockOrderResponse(new Response(null, { status: 500 }));
  render(<OrderSuccessPage />);

  expect(await screen.findByText('Không thể tải trạng thái')).toBeTruthy();
  expect(screen.queryByText(/đã thanh toán|giao dịch thành công/i)).toBeNull();
});

it.each([
  ['PAID', 'Đã thanh toán'],
  ['PREPARING', 'Đang pha chế'],
])('hiển thị trạng thái %s sau khi SePay xác nhận thanh toán', async (status, label) => {
  mockOrderResponse(Response.json({ ...paidOrder, status }));
  render(<SePayPaymentPage />);

  expect(await screen.findByText('Trạng thái đơn:')).toBeTruthy();
  expect(screen.getByText(label)).toBeTruthy();
});
