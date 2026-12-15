import { renderIcon } from "./icons.js";
import { announcePolite, setDialogFeedback, type FeedbackVariant } from "./ui.js";

export function qs<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Missing element: ${selector}`);
  return el;
}

export function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return c;
    }
  });
}

export function serverDown(): never {
  throw new Error("אין חיבור לשרת. בדוק את חיבור האינטרנט ונסה לרענן את הדף");
}

export async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch(serverDown);

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    if (res.status === 401 || res.status === 403 || res.redirected) {
      throw new Error("פג תוקף ההתחברות. רענן את הדף כדי להתחבר מחדש");
    }
    throw new Error(`תגובה לא צפויה מהשרת (${res.status})`);
  }

  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || "שגיאה");
  }
  return data;
}

export type ToastVariant = FeedbackVariant;

let toastTimer: number | undefined;
let toastEventsBound = false;
let priorFocusBeforeToast: HTMLElement | null = null;

function hideToast(el: HTMLElement): void {
  const wasFocused = el.contains(document.activeElement);
  try {
    if (typeof el.hidePopover === "function" && el.matches(":popover-open")) {
      el.hidePopover();
    } else {
      el.classList.remove(":popover-open");
    }
  } catch {
    el.classList.remove(":popover-open");
  }
  if (wasFocused && priorFocusBeforeToast?.isConnected) {
    priorFocusBeforeToast.focus();
  }
}

function scheduleToastHide(el: HTMLElement): void {
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    if (el.contains(document.activeElement)) return;
    hideToast(el);
  }, 4000);
}

function bindToastEvents(el: HTMLElement): void {
  if (toastEventsBound) return;
  toastEventsBound = true;

  el.addEventListener("focusin", () => {
    window.clearTimeout(toastTimer);
  });
  el.addEventListener("focusout", () => {
    if (!el.contains(document.activeElement)) {
      scheduleToastHide(el);
    }
  });
  el.addEventListener("toggle", () => {
    const open = el.matches(":popover-open");
    if (!open && priorFocusBeforeToast?.isConnected && document.activeElement === document.body) {
      priorFocusBeforeToast.focus();
    }
  });
}

export function toast(msg: string, variant?: ToastVariant): void {
  const isSuccess = variant === "success";
  const resolvedVariant: FeedbackVariant = variant ?? "default";

  // Do not show background toasts while a modal dialog is open; route to the topmost open dialog's inline banner.
  const openDialogs = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]:not(#confirmDlg)"));
  const openDialog = openDialogs.at(-1);
  if (openDialog && openDialog.querySelector(".dlg-feedback")) {
    setDialogFeedback(openDialog, msg, resolvedVariant);
    return;
  }

  const t = qs("#toast");
  const body = qs("#toastBody");
  bindToastEvents(t);

  if (document.activeElement instanceof HTMLElement && !t.contains(document.activeElement)) {
    priorFocusBeforeToast = document.activeElement;
  }

  t.classList.toggle("toast-success", isSuccess);
  body.innerHTML = isSuccess
    ? `${renderIcon("check-circle", { size: 16, className: "toast-icon" })}<span>${esc(msg)}</span>`
    : `<span>${esc(msg)}</span>`;

  try {
    if (typeof t.showPopover === "function") {
      if (!t.matches(":popover-open")) {
        t.showPopover();
      }
    } else {
      t.classList.add(":popover-open");
    }
  } catch {
    t.classList.add(":popover-open");
  }

  announcePolite(msg);
  scheduleToastHide(t);
}
