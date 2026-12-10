import { get, writable } from "svelte/store";

export type ToastType = "success" | "error" | "warning" | "info";

export interface ToastUndo {
  label: string;
  onUndo: () => void | Promise<void>;
}

export interface ToastOptions {
  type?: ToastType;
  duration?: number;
  dismissible?: boolean;
  undo?: ToastUndo;
}

export interface Toast {
  id: string;
  message: string;
  type: ToastType;
  createdAt: number;
  dismissible: boolean;
  undo?: ToastUndo;
  timeoutId?: ReturnType<typeof setTimeout>;
  remainingMs?: number;
  timerStartedAt?: number;
}

const DEFAULT_DURATION_MS = 4000;
const ERROR_DURATION_MS = 8000;
const MAX_TOASTS = 5;

function generateId(): string {
  return crypto.randomUUID();
}

function createToastStore() {
  const store = writable<Toast[]>([]);
  const { subscribe, update } = store;

  function clearToastTimer(toast: Toast) {
    if (toast.timeoutId !== undefined) {
      clearTimeout(toast.timeoutId);
      delete toast.timeoutId;
    }
  }

  function startTimer(toast: Toast, ms: number) {
    toast.remainingMs = ms;
    toast.timerStartedAt = Date.now();
    toast.timeoutId = setTimeout(() => {
      remove(toast.id);
    }, ms);
  }

  function pause(id: string) {
    const toast = get(store).find((t) => t.id === id);
    if (toast?.timeoutId === undefined || toast.remainingMs === undefined) return;
    clearToastTimer(toast);
    toast.remainingMs = Math.max(
      0,
      toast.remainingMs - (Date.now() - (toast.timerStartedAt ?? 0)),
    );
  }

  function resume(id: string) {
    const toast = get(store).find((t) => t.id === id);
    if (!toast || toast.timeoutId !== undefined || toast.remainingMs === undefined) return;
    startTimer(toast, toast.remainingMs);
  }

  function remove(id: string) {
    update((toasts) => {
      const target = toasts.find((t) => t.id === id);
      if (target) clearToastTimer(target);
      return toasts.filter((t) => t.id !== id);
    });
  }

  function show(message: string, options: ToastOptions = {}): string {
    const id = generateId();
    const type = options.type ?? "info";
    const duration =
      options.duration ?? (type === "error" ? ERROR_DURATION_MS : DEFAULT_DURATION_MS);
    const dismissible = options.dismissible ?? true;

    const toast: Toast = {
      id,
      message,
      type,
      createdAt: Date.now(),
      dismissible,
      ...(options.undo ? { undo: options.undo } : {}),
    };

    update((toasts) => {
      const next = [...toasts, toast];
      while (next.length > MAX_TOASTS) {
        const dropped = next.shift();
        if (dropped) clearToastTimer(dropped);
      }
      return next;
    });

    if (duration > 0) startTimer(toast, duration);

    return id;
  }

  return {
    subscribe,
    remove,
    pause,
    resume,
    success: (message: string, options: Omit<ToastOptions, "type"> = {}) =>
      show(message, { ...options, type: "success" }),
    error: (message: string, options: Omit<ToastOptions, "type"> = {}) =>
      show(message, { ...options, type: "error" }),
    warning: (message: string, options: Omit<ToastOptions, "type"> = {}) =>
      show(message, { ...options, type: "warning" }),
    info: (message: string, options: Omit<ToastOptions, "type"> = {}) =>
      show(message, { ...options, type: "info" }),
  };
}

export const toasts = createToastStore();
