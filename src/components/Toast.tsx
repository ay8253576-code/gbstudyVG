import {useEffect, useState} from 'react';
import {CheckCircle2, AlertCircle, Info} from 'lucide-react';

export interface ToastMessage {
  id: number;
  text: string;
  variant?: 'success' | 'error' | 'info';
}

type Listener = (msg: ToastMessage) => void;
const listeners = new Set<Listener>();
let nextId = 1;

export function showToast(text: string, variant: ToastMessage['variant'] = 'info'): void {
  const msg: ToastMessage = {id: nextId++, text, variant};
  listeners.forEach((fn) => fn(msg));
}

export function ToastViewport() {
  const [items, setItems] = useState<ToastMessage[]>([]);

  useEffect(() => {
    const onToast: Listener = (msg) => {
      setItems((prev) => [...prev.slice(-3), msg]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((item) => item.id !== msg.id));
      }, 3200);
    };
    listeners.add(onToast);
    return () => {
      listeners.delete(onToast);
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex max-w-sm flex-col gap-2">
      {items.map((item) => {
        const Icon =
          item.variant === 'success'
            ? CheckCircle2
            : item.variant === 'error'
              ? AlertCircle
              : Info;
        const accent =
          item.variant === 'success'
            ? 'text-green-600 dark:text-green-400'
            : item.variant === 'error'
              ? 'text-red-600 dark:text-red-400'
              : 'text-[#5a4bda] dark:text-[#29ff94]';
        return (
          <div
            key={item.id}
            className="pointer-events-auto flex items-center gap-2.5 rounded-lg border bg-background px-4 py-3 text-sm font-medium text-foreground shadow-lg divshadow"
          >
            <Icon className={`h-4 w-4 shrink-0 ${accent}`} />
            <span>{item.text}</span>
          </div>
        );
      })}
    </div>
  );
}
