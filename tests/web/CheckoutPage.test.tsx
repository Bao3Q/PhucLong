import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CheckoutPage from '@/app/checkout/page';
import VouchersPage from '@/app/vouchers/page';
import { setToken } from '@/lib/auth';
import { CartProvider } from '@/lib/cart';

vi.mock('@/components/SiteHeader', () => ({ default: () => null }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const fetchMock = vi.fn<typeof fetch>();
let loyaltyPoints: number;
let usedCodes: string[];

beforeEach(() => {
  loyaltyPoints = 3;
  usedCodes = [];
  setToken('test-token');
  localStorage.setItem('phuclong_cart', JSON.stringify([{
    id: '1-S',
    product: { id: '1', name: 'Trà', basePrice: 50000 },
    size: 'S',
    toppings: [],
    note: '',
    quantity: 1,
    totalPrice: 50000,
  }]));
  fetchMock.mockImplementation(async (url) => {
    if (String(url).endsWith('/payments/loyalty')) {
      return Response.json({ userId: '1', loyaltyPoints });
    }
    if (String(url).endsWith('/promotions/available')) {
      return Response.json([{
        id: 1, code: 'WELCOME10', name: 'Giảm 10% đơn đầu tiên',
        discountType: 'PERCENT', discountValue: 10, minOrderAmount: 50000,
      }, {
        id: 2, code: 'HELLO', name: 'Ưu đãi HELLO',
        discountType: 'FIXED', discountValue: 5000, minOrderAmount: 50000,
      }]);
    }
    if (String(url).endsWith('/promotions/redemption')) {
      return Response.json({ usedCodes });
    }
    if (String(url).endsWith('/promotions/validate')) {
      return Response.json({ code: 'WELCOME10', discountAmount: 5000, total: 45000 });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

it('chỉ chuyển màu và tắt sao chép trên thẻ của mã đã dùng', async () => {
  usedCodes = ['WELCOME10'];
  render(<VouchersPage />);
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Đã sử dụng ưu đãi' });
  expect(button.disabled).toBe(true);
  const [welcome, hello] = screen.getAllByRole('article');
  expect(within(welcome).getByText('WELCOME10')).toBeTruthy();
  expect(welcome.classList.contains('bg-stone-50')).toBe(true);
  expect(hello.classList.contains('bg-stone-50')).toBe(false);
  expect(within(hello).getByRole<HTMLButtonElement>('button', { name: 'Sao chép mã HELLO' }).disabled).toBe(false);
});

it('cho chọn mã HELLO sau khi đã dùng WELCOME10', async () => {
  usedCodes = ['WELCOME10'];
  render(<CartProvider><CheckoutPage /></CartProvider>);
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Mã giảm giá' });
  await screen.findByRole('option', { name: /HELLO/ });
  await waitFor(() => expect(screen.queryByRole('option', { name: /WELCOME10/ })).toBeNull());
  expect(select.disabled).toBe(false);
  fireEvent.change(select, { target: { value: 'HELLO' } });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Áp dụng' }).disabled).toBe(false);
});

it('để trống ô voucher của tài khoản đã dùng, vẫn cho đặt đơn', async () => {
  usedCodes = ['WELCOME10', 'HELLO'];
  render(<CartProvider><CheckoutPage /></CartProvider>);
  const option = await screen.findByRole('option', { name: '' });
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Mã giảm giá' });
  expect(select.disabled).toBe(true);
  expect(select.value).toBe('');
  expect(option.textContent).toBe('');
  expect(select.options).toHaveLength(1);
  expect(select.classList.contains('bg-stone-100')).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Áp dụng' }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Xác nhận trả/ }).disabled).toBe(false);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  router.push.mockClear();
  router.replace.mockClear();
});

it('cập nhật tiền theo số lượng và về menu khi giảm món cuối về 0', async () => {
  const [item] = JSON.parse(localStorage.getItem('phuclong_cart')!);
  localStorage.setItem('phuclong_cart', JSON.stringify([{
    ...item,
    size: 'M',
    toppings: [{ name: 'Trân châu', price: 5000 }],
    totalPrice: 60000,
  }]));
  render(<CartProvider><CheckoutPage /></CartProvider>);
  await screen.findByText('Số điểm hiện có: 3 điểm');
  expect(router.replace).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: /Tăng số lượng Trà/ }));
  expect(screen.getByRole('button', { name: /Xác nhận trả 120\.000/ })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem('phuclong_cart')!)).toEqual([
    expect.objectContaining({ quantity: 2, totalPrice: 120000 }),
  ]);

  const decrease = screen.getByRole('button', { name: /Giảm số lượng Trà/ });
  fireEvent.click(decrease);
  expect(screen.getByRole('button', { name: /Xác nhận trả 60\.000/ })).toBeTruthy();
  expect(router.replace).not.toHaveBeenCalled();

  fireEvent.click(decrease);
  expect(JSON.parse(localStorage.getItem('phuclong_cart')!)).toEqual([]);
  expect(router.replace).toHaveBeenCalledWith('/');
});

it('về menu khi mở trang thanh toán với giỏ trống', async () => {
  localStorage.removeItem('phuclong_cart');
  render(<CartProvider><CheckoutPage /></CartProvider>);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
});

it('khóa nút tăng khi giỏ đã đạt giới hạn pha theo size', async () => {
  const [item] = JSON.parse(localStorage.getItem('phuclong_cart')!);
  item.product.availability = { bySize: { S: 1, M: 2, L: 0 }, cupsAvailable: 3 };
  localStorage.setItem('phuclong_cart', JSON.stringify([item]));
  render(<CartProvider><CheckoutPage /></CartProvider>);
  await screen.findByText('Số điểm hiện có: 3 điểm');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Tăng số lượng Trà/ }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Giảm số lượng Trà/ }).disabled).toBe(false);
});

it('tiếp tục sang trang xác nhận khi giỏ được dọn trong lúc thanh toán', async () => {
  const fallback = fetchMock.getMockImplementation()!;
  let finishPayment!: (response: Response) => void;
  const payment = new Promise<Response>((resolve) => { finishPayment = resolve; });
  fetchMock.mockImplementation((url, init) => {
    if (String(url).endsWith('/orders')) return Promise.resolve(Response.json({ id: 7 }));
    if (String(url).endsWith('/payments')) return payment;
    return fallback(url, init);
  });
  render(<CartProvider><CheckoutPage /></CartProvider>);
  await screen.findByText('Số điểm hiện có: 3 điểm');

  fireEvent.click(screen.getByRole('radio', { name: 'Thẻ ngân hàng' }));
  fireEvent.click(screen.getByRole('button', { name: /Xác nhận trả/ }));
  await screen.findByRole('heading', { name: 'Đang xử lý thanh toán…' });
  expect(router.replace).not.toHaveBeenCalled();

  finishPayment(Response.json({ transactionId: 'TXN-7' }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith('/order-success?orderId=7&transId=TXN-7'));
  expect(router.replace).not.toHaveBeenCalled();
});

it('chọn, áp dụng và bỏ voucher từ combobox, chỉ hiển thị các phương thức thanh toán ngân hàng', async () => {
  render(<CartProvider><CheckoutPage /></CartProvider>);

  const select = screen.getByRole('combobox', { name: 'Mã giảm giá' });
  await screen.findByRole('option', { name: /WELCOME10.*Giảm 10% đơn đầu tiên/ });
  fireEvent.change(select, { target: { value: 'WELCOME10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
  await screen.findByText('Giảm giá (WELCOME10)');
  expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/promotions/validate'), expect.objectContaining({
    body: JSON.stringify({ code: 'WELCOME10', subtotal: 50000 }),
  }));

  fireEvent.change(select, { target: { value: '' } });
  expect(screen.queryByText('Giảm giá (WELCOME10)')).toBeNull();
  expect(screen.queryByText('Ví điện tử')).toBeNull();
  expect(screen.getByText('Thẻ ngân hàng')).toBeTruthy();
  expect(screen.getByText('Chuyển khoản ngân hàng')).toBeTruthy();
});

it('báo lỗi và chặn xác nhận khi nhập quá số dư điểm, nút Tối đa dùng đúng số dư', async () => {
  render(<CartProvider><CheckoutPage /></CartProvider>);
  await screen.findByText('Số điểm hiện có: 3 điểm');
  const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Số điểm muốn đổi' });
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: /Xác nhận trả/ });

  fireEvent.change(input, { target: { value: '4' } });
  expect(screen.getByRole('alert').textContent).toContain('Bạn chỉ có 3 điểm thưởng');
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(confirm.disabled).toBe(true);
  expect(screen.queryByText('Đổi 3 điểm')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Tối đa' }));
  expect(confirm.disabled).toBe(false);
  expect(input.value).toBe('3');
  expect(screen.getByText('Đổi 3 điểm')).toBeTruthy();
});

it('tính lại số điểm tối đa theo giá trị đơn sau khi áp voucher', async () => {
  loyaltyPoints = 20;
  render(<CartProvider><CheckoutPage /></CartProvider>);
  await screen.findByText('Số điểm hiện có: 20 điểm');
  const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Số điểm muốn đổi' });
  fireEvent.click(screen.getByRole('button', { name: 'Tối đa' }));
  expect(input.value).toBe('10');

  fireEvent.change(screen.getByRole('combobox', { name: 'Mã giảm giá' }), { target: { value: 'WELCOME10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
  await screen.findByText('Giảm giá (WELCOME10)');
  expect(screen.getByRole('alert').textContent).toContain('Đơn hàng này dùng tối đa 9 điểm');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Xác nhận trả/ }).disabled).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Tối đa' }));
  expect(input.value).toBe('9');
  expect(screen.getByText('Đổi 9 điểm')).toBeTruthy();
});
