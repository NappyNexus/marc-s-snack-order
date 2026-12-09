import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CartProvider, useCart } from "@/hooks/use-cart";
import { supabase } from "@/integrations/supabase/client";
import type { MenuItem } from "@/lib/menu-data";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: vi.fn() },
}));

const item: MenuItem = {
  id: "test-item",
  name: "Pastelito de prueba",
  price: 60,
  category: "Pruebas",
  stock: 1,
};

function wrapper({ children }: { children: ReactNode }) {
  return <CartProvider>{children}</CartProvider>;
}

function mockInventory(initialStock: number) {
  let stock = initialStock;
  let reserved = 0;

  vi.mocked(supabase.rpc).mockImplementation(async (name, args) => {
    if (name !== "reserve_cart_item") return { data: null, error: null };

    const quantity = (args as { _quantity: number })._quantity;
    const delta = quantity - reserved;
    await Promise.resolve();
    if (delta > stock) return { data: false, error: null };

    stock -= delta;
    reserved = quantity;
    return { data: true, error: null };
  });

  return () => stock;
}

describe("cart inventory reservations", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(supabase.rpc).mockReset();
  });

  it("adds only one unit when a product with one in stock is clicked twice", async () => {
    const remainingStock = mockInventory(1);
    const { result } = renderHook(() => useCart(), { wrapper });

    await act(async () => {
      await Promise.all([
        result.current.addItem(item),
        result.current.addItem(item),
      ]);
    });

    expect(result.current.items).toHaveLength(1);
    expect(result.current.items[0].quantity).toBe(1);
    expect(remainingStock()).toBe(0);
    expect(
      vi.mocked(supabase.rpc).mock.calls
        .filter(([name]) => name === "reserve_cart_item")
        .map(([, args]) => (args as { _quantity: number })._quantity),
    ).toEqual([1, 2]);
  });

  it("processes two rapid increases in order when enough stock exists", async () => {
    mockInventory(3);
    const { result } = renderHook(() => useCart(), { wrapper });

    await act(async () => {
      await result.current.addItem(item);
    });
    await act(async () => {
      await Promise.all([
        result.current.changeQuantity(item.id, 1),
        result.current.changeQuantity(item.id, 1),
      ]);
    });

    expect(result.current.items[0].quantity).toBe(3);
  });
});
