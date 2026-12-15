import { renderIcon } from "./icons.js";

export type FeedbackVariant = "default" | "success" | "error";

interface AriaNotifyDocument extends Document {
  ariaNotify?: (announcement: string) => void;
}

let platformInitialized = false;

export function announcePolite(message: string): void {
  const clean = message.trim();
  if (!clean) return;
  const doc = document as AriaNotifyDocument;
  if (typeof doc.ariaNotify === "function") {
    doc.ariaNotify(clean);
    return;
  }
  const region = document.getElementById("srAnnouncer");
  if (!region) return;
  region.textContent = "";
  window.setTimeout(() => {
    region.textContent = clean;
  }, 50);
}

export function setDialogFeedback(
  dialog: HTMLDialogElement,
  message: string,
  variant: FeedbackVariant = "default",
): void {
  const box = dialog.querySelector<HTMLElement>(".dlg-feedback");
  if (!box) return;
  const clean = message.trim();
  if (!clean) {
    clearDialogFeedback(dialog);
    return;
  }
  box.hidden = false;
  box.classList.toggle("is-success", variant === "success");
  box.classList.toggle("is-error", variant === "error");
  box.setAttribute("role", variant === "error" ? "alert" : "status");
  box.setAttribute("aria-live", variant === "error" ? "assertive" : "polite");

  const iconHtml =
    variant === "success"
      ? renderIcon("check-circle", { size: 16 })
      : variant === "error"
        ? renderIcon("alert-triangle", { size: 16 })
        : "";
  box.replaceChildren();
  if (iconHtml) {
    const iconWrap = document.createElement("span");
    iconWrap.className = "icon-slot";
    iconWrap.innerHTML = iconHtml;
    box.append(iconWrap);
  }
  const textSpan = document.createElement("span");
  textSpan.textContent = clean;
  box.append(textSpan);
}

export function clearDialogFeedback(dialog: HTMLDialogElement): void {
  const box = dialog.querySelector<HTMLElement>(".dlg-feedback");
  if (!box) return;
  box.hidden = true;
  box.classList.remove("is-success", "is-error");
  box.replaceChildren();
}

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  const dlg = document.getElementById("confirmDlg") as HTMLDialogElement | null;
  if (!dlg) {
    return Promise.resolve(false);
  }
  const titleEl = document.getElementById("confirmTitle");
  const msgEl = document.getElementById("confirmMessage");
  const okBtn = document.getElementById("confirmOkBtn");
  const cancelBtn = document.getElementById("confirmCancelBtn");

  if (titleEl) titleEl.textContent = options.title ?? "אישור פעולה";
  if (msgEl) msgEl.textContent = options.message;
  if (okBtn) okBtn.textContent = options.confirmLabel ?? "מחק";
  if (cancelBtn) cancelBtn.textContent = options.cancelLabel ?? "ביטול";

  dlg.returnValue = "";
  return new Promise<boolean>((resolve) => {
    dlg.addEventListener(
      "close",
      () => {
        const confirmed = dlg.returnValue === "confirm";
        dlg.returnValue = "";
        resolve(confirmed);
      },
      { once: true },
    );
    dlg.showModal();
  });
}

export async function withBusy<T>(
  button: HTMLButtonElement | null,
  fn: () => Promise<T>,
): Promise<T> {
  if (!button) return fn();
  const prevDisabled = button.disabled;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    return await fn();
  } finally {
    button.disabled = prevDisabled;
    button.removeAttribute("aria-busy");
  }
}

export async function withFormBusy<T>(
  form: HTMLFormElement,
  fn: () => Promise<T>,
): Promise<T> {
  const submitter = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  return withBusy(submitter, fn);
}

function installClosedByFallback(): void {
  if ("closedBy" in HTMLDialogElement.prototype) return;

  const isOutside = (e: PointerEvent, dialog: HTMLDialogElement): boolean => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e, dialog);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e, dialog)) {
        dialog.close();
      }
      pressedOutside = false;
    });
  }
}

function linkFieldError(el: HTMLElement, shown: boolean): void {
  const errorId = el.dataset.error;
  if (!errorId) return;
  const ids = (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length > 0) {
    el.setAttribute("aria-describedby", ids.join(" "));
  } else {
    el.removeAttribute("aria-describedby");
  }
}

function installValidationAriaSync(): void {
  const supportsUserInvalid =
    typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("selector(:user-invalid)");
  const dirtyState = new WeakMap<Element, { interacted: boolean; blurred: boolean }>();

  const isValidatable = (el: EventTarget | null): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
    el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;

  const syncControl = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): void => {
    let invalid = false;
    if (supportsUserInvalid) {
      invalid = el.matches(":user-invalid");
    } else {
      const st = dirtyState.get(el);
      invalid = Boolean(st?.interacted && st?.blurred && !el.validity.valid);
      el.classList.toggle("user-invalid-fallback", invalid);
    }
    el.setAttribute("aria-invalid", invalid ? "true" : "false");
    linkFieldError(el, invalid);
  };

  for (const el of document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    "input, select, textarea",
  )) {
    el.setAttribute("aria-invalid", "false");
  }

  document.addEventListener(
    "blur",
    (e) => {
      if (!isValidatable(e.target)) return;
      const st = dirtyState.get(e.target) ?? { interacted: false, blurred: false };
      st.blurred = true;
      dirtyState.set(e.target, st);
      syncControl(e.target);
    },
    true,
  );

  document.addEventListener("input", (e) => {
    if (!isValidatable(e.target)) return;
    const st = dirtyState.get(e.target) ?? { interacted: false, blurred: false };
    st.interacted = true;
    dirtyState.set(e.target, st);
    syncControl(e.target);
  });

  document.addEventListener(
    "change",
    (e) => {
      if (!isValidatable(e.target)) return;
      const st = dirtyState.get(e.target) ?? { interacted: false, blurred: false };
      st.interacted = true;
      dirtyState.set(e.target, st);
      syncControl(e.target);
    },
    true,
  );

  document.addEventListener(
    "invalid",
    (e) => {
      if (!isValidatable(e.target)) return;
      dirtyState.set(e.target, { interacted: true, blurred: true });
      syncControl(e.target);
    },
    true,
  );

  document.addEventListener(
    "reset",
    (e) => {
      if (!(e.target instanceof HTMLFormElement)) return;
      const form = e.target;
      window.setTimeout(() => {
        for (const el of Array.from(form.elements)) {
          if (!isValidatable(el)) continue;
          dirtyState.delete(el);
          el.classList.remove("user-invalid-fallback");
          el.setAttribute("aria-invalid", "false");
          linkFieldError(el, false);
        }
      });
    },
    true,
  );
}

export function initPlatformEnhancements(): void {
  if (platformInitialized) return;
  platformInitialized = true;

  if (!("commandForElement" in HTMLButtonElement.prototype)) {
    void import("invokers-polyfill");
  }

  if (!Object.hasOwn(HTMLElement.prototype, "popover")) {
    void import("@oddbird/popover-polyfill");
  }

  if (!Object.hasOwn(HTMLElement.prototype, "focusGroup")) {
    void import("@microsoft/focusgroup-polyfill").then((mod) => {
      mod.polyfill(document.body);
    });
  }

  installClosedByFallback();
  installValidationAriaSync();

  for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog")) {
    dialog.addEventListener("close", () => clearDialogFeedback(dialog));
  }
}
