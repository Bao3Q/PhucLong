import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Home from '@/app/page';
import { CartProvider } from '@/lib/cart';

vi.mock('@/components/SiteHeader', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('làm xám món hết, cảnh báo dưới 5 ly và giới hạn số lượng theo size', async () => {
  const product = { basePrice: 45000, description: '', image: '/coffee.jpg' };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([
    { ...product, id: '1', name: 'Cà phê hết', availability: { bySize: { S: 0, M: 0, L: 0 }, cupsAvailable: 0 } },
    { ...product, id: '2', name: 'Trà còn ít', availability: { bySize: { S: 0, M: 1, L: 2 }, cupsAvailable: 3 } },
    { ...product, id: '3', name: 'Trà còn đủ', availability: { bySize: { S: 5, M: 5, L: 5 }, cupsAvailable: 15 } },
  ])));
  render(<CartProvider><Home /></CartProvider>);

  const soldOut = await screen.findByRole<HTMLButtonElement>('button', { name: 'Chọn Cà phê hết' });
  expect(soldOut.disabled).toBe(true);
  expect(screen.getByText('Hết hàng')).toBeTruthy();
  expect(screen.getByRole('img', { name: 'Cà phê hết' }).classList.contains('grayscale')).toBe(true);
  expect(screen.getByText('Chỉ còn 3 ly')).toBeTruthy();
  expect(screen.queryByText('Chỉ còn 5 ly')).toBeNull();
  fireEvent.click(screen.getByRole('heading', { name: 'Cà phê hết' }));
  expect(screen.queryByRole('button', { name: /Thêm vào giỏ/ })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Chọn Trà còn ít' }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^S / }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Tăng số lượng' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Thêm vào giỏ/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Chọn Trà còn ít' }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^M / }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Tăng số lượng' }).disabled).toBe(true);
});
