import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { CartItem, MenuItem } from "@/lib/menu-data";

interface CartContextType {
  items: CartItem[];
  addItem: (item: MenuItem) => Promise<void>;
  removeItem: (id: string) => Promise<void>;
  updateQuantity: (id: string, qty: number) => Promise<void>;
  changeQuantity: (id: string, delta: number) => Promise<void>;
  clearCart: (options?: { releaseReservations?: boolean }) => Promise<void>;
  completeReservations: () => Promise<void>;
  totalItems: number;
  totalPrice: number;
}

const CartContext = createContext<CartContextType | null>(null);
const CART_SESSION_KEY = "marcs-snackks-cart-session";

function getCartSessionKey() {
  const stored = localStorage.getItem(CART_SESSION_KEY);
  if (stored) return stored;
  const key = crypto.randomUUID();
  localStorage.setItem(CART_SESSION_KEY, key);
  return key;
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [sessionKey] = useState(getCartSessionKey);
  const itemsRef = useRef<CartItem[]>([]);
  const itemsCountRef = useRef(0);
  const itemOperationsRef = useRef(new Map<string, Promise<void>>());

  const commitItems = useCallback((updater: (current: CartItem[]) => CartItem[]) => {
    const next = updater(itemsRef.current);
    itemsRef.current = next;
    setItems(next);
  }, []);

  const enqueueItemOperation = useCallback((id: string, operation: () => Promise<void>) => {
    const previous = itemOperationsRef.current.get(id) ?? Promise.resolve();
    const next = previous.then(operation, operation);
    itemOperationsRef.current.set(id, next);

    return next.finally(() => {
      if (itemOperationsRef.current.get(id) === next) {
        itemOperationsRef.current.delete(id);
      }
    });
  }, []);

  const reserveQuantity = useCallback(async (id: string, quantity: number) => {
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const { data, error } = await supabase.rpc("reserve_cart_item", {
      _session_key: sessionKey,
      _item_id: id,
      _quantity: quantity,
      _expires_at: expiresAt,
    });

    if (error || data === false) {
      toast.error("No hay suficiente inventario disponible");
      return false;
    }

    return true;
  }, [sessionKey]);

  const addItem = useCallback((item: MenuItem) => enqueueItemOperation(item.id, async () => {
    const currentQuantity = itemsRef.current.find((i) => i.id === item.id)?.quantity ?? 0;
    const reserved = await reserveQuantity(item.id, currentQuantity + 1);
    if (!reserved) return;

    commitItems((current) => {
      const existing = current.find((i) => i.id === item.id);
      if (existing) {
        return current.map((i) => i.id === item.id ? { ...i, quantity: i.quantity + 1, stock: item.stock } : i);
      }
      return [...current, { ...item, quantity: 1 }];
    });
  }), [commitItems, enqueueItemOperation, reserveQuantity]);

  const updateQuantity = useCallback((id: string, qty: number) => enqueueItemOperation(id, async () => {
    const nextQuantity = Math.max(0, qty);
    const reserved = await reserveQuantity(id, nextQuantity);
    if (!reserved) return;

    commitItems((current) => nextQuantity === 0
      ? current.filter((i) => i.id !== id)
      : current.map((i) => i.id === id ? { ...i, quantity: nextQuantity } : i));
  }), [commitItems, enqueueItemOperation, reserveQuantity]);

  const changeQuantity = useCallback((id: string, delta: number) => enqueueItemOperation(id, async () => {
    const currentQuantity = itemsRef.current.find((i) => i.id === id)?.quantity ?? 0;
    const nextQuantity = Math.max(0, currentQuantity + delta);
    const reserved = await reserveQuantity(id, nextQuantity);
    if (!reserved) return;

    commitItems((current) => nextQuantity === 0
      ? current.filter((i) => i.id !== id)
      : current.map((i) => i.id === id ? { ...i, quantity: nextQuantity } : i));
  }), [commitItems, enqueueItemOperation, reserveQuantity]);

  const removeItem = useCallback(async (id: string) => {
    await updateQuantity(id, 0);
  }, [updateQuantity]);

  const clearCart = useCallback(async (options?: { releaseReservations?: boolean }) => {
    if (options?.releaseReservations !== false) {
      await supabase.rpc("release_cart_reservations", { _session_key: sessionKey });
    }
    commitItems(() => []);
  }, [commitItems, sessionKey]);

  const completeReservations = useCallback(async () => {
    await supabase.rpc("complete_cart_reservations", { _session_key: sessionKey });
    localStorage.removeItem(CART_SESSION_KEY);
  }, [sessionKey]);

  useEffect(() => {
    itemsCountRef.current = items.length;
  }, [items.length]);

  useEffect(() => {
    const releaseOnExit = () => {
      if (itemsCountRef.current > 0) void supabase.rpc("release_cart_reservations", { _session_key: sessionKey });
    };

    window.addEventListener("pagehide", releaseOnExit);
    return () => {
      window.removeEventListener("pagehide", releaseOnExit);
      releaseOnExit();
    };
  }, [sessionKey]);

  const totalItems = items.reduce((sum, i) => sum + i.quantity, 0);
  const totalPrice = items.reduce((sum, i) => sum + i.price * i.quantity, 0);

  return (
    <CartContext.Provider value={{ items, addItem, removeItem, updateQuantity, changeQuantity, clearCart, completeReservations, totalItems, totalPrice }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
