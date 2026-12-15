import type {
  AppStateResponse,
  Customer,
  MessageChannel,
  MessageLogEntry,
  MessageMode,
  ProductConfig,
} from "../shared/types.js";
import { api, esc, qs, toast } from "./api.js";
import {
  applyDatePreset,
  filterAndSortCustomers,
  hasAnyFilter,
  type NextContactFilter,
  type SortDir,
  type SortKey,
  type TableFilters,
} from "./filters.js";
import { hydrateIcons, renderIcon } from "./icons.js";
import { initImportDialog } from "./import.js";
import { initSettingsDialog } from "./settings.js";
import {
  announcePolite,
  clearDialogFeedback,
  confirmAction,
  initPlatformEnhancements,
  withBusy,
  withFormBusy,
} from "./ui.js";

hydrateIcons();
initPlatformEnhancements();

const mobileQuery = window.matchMedia("(max-width: 840px)");

let state: AppStateResponse | null = null;
let editingId: number | null = null;
let sortKey: SortKey = "next_contact_date";
let sortDir: SortDir = "asc";
let lastLoadedAt = 0;

interface MovableParentNode extends ParentNode {
  moveBefore?: (node: Node, child: Node | null) => void;
}

function localTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addLocalDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function fmtDateFull(iso: string | null): string {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return new Date(iso).toLocaleDateString("he-IL");
}

function statusLabelMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const s of state?.config.statuses ?? []) {
    map[s.key] = s.label;
  }
  return map;
}

function defaultStatusKey(): string {
  const statuses = state?.config.statuses ?? [];
  const hasNew = statuses.find((s) => s.key === "new");
  return hasNew ? hasNew.key : (statuses[0]?.key ?? "");
}

function sortColumnLabel(key: SortKey): string {
  switch (key) {
    case "full_name":
      return "שם מלא";
    case "next_contact_date":
      return "התאריך הבא ליצירת קשר";
    case "status":
      return "סטטוס";
    case "created_at":
      return "תאריך יצירה";
  }
}

async function load(): Promise<void> {
  try {
    state = await api<AppStateResponse>("GET", "/api/state");
    lastLoadedAt = Date.now();
    render();
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "error");
  }
}

// ------------------------------------------------------------------ render
function render(): void {
  if (!state) return;
  const cfg = state.config;
  qs("#bizName").textContent = cfg.business_name;
  const pill = qs("#mailMode");
  pill.textContent = cfg.email_mode === "real" ? "מייל: פעיל" : "מייל: מצב הדגמה (לא נשלח בפועל)";
  pill.classList.toggle("real", cfg.email_mode === "real");

  // Populate filter & form status selects preserving current values
  const filterStatus = qs<HTMLSelectElement>("#filterStatus");
  const keepFilterStatus = filterStatus.value;
  filterStatus.innerHTML =
    `<option value="">סטטוס: הכל</option>` +
    cfg.statuses.map((s) => `<option value="${esc(s.key)}">${esc(s.label)}</option>`).join("");
  if (keepFilterStatus && cfg.statuses.some((s) => s.key === keepFilterStatus)) {
    filterStatus.value = keepFilterStatus;
  }

  const filterProduct = qs<HTMLSelectElement>("#filterProduct");
  const keepFilterProd = filterProduct.value;
  filterProduct.innerHTML =
    `<option value="">מוצר / מופע: הכל</option>` +
    Object.entries(cfg.products)
      .map(([k, p]) => `<option value="${esc(k)}">${esc(p.title)}</option>`)
      .join("");
  if (keepFilterProd && keepFilterProd in cfg.products) {
    filterProduct.value = keepFilterProd;
  }

  const editStatus = qs<HTMLSelectElement>("#editForm [name=status]");
  const keepEditStatus = editStatus.value;
  editStatus.innerHTML = cfg.statuses
    .map((s) => `<option value="${esc(s.key)}">${esc(s.label)}</option>`)
    .join("");
  if (keepEditStatus && cfg.statuses.some((s) => s.key === keepEditStatus)) {
    editStatus.value = keepEditStatus;
  }

  // If edit dialog is currently open, refresh product chips preserving checked items
  if (qs<HTMLDialogElement>("#editDlg").open) {
    renderProductChips(getSelectedProducts());
  }

  renderAlerts();
  renderDueBanner();
  renderTable();
}

function renderAlerts(): void {
  if (!state) return;
  qs("#alerts").innerHTML = state.notifications
    .map((n) => {
      const iconName =
        n.kind === "error" ? "alert-triangle" : n.kind === "followup_manual" ? "phone" : "bell";
      return `
    <div class="alert ${n.kind === "followup_manual" ? "manual" : n.kind === "error" ? "error" : ""}">
      <span class="alert-icon">${renderIcon(iconName, { size: 17 })}</span>
      <span>${esc(n.text)}</span>
      <button type="button" data-read="${n.id}">הבנתי</button>
    </div>`;
    })
    .join("");
}

function renderDueBanner(): void {
  if (!state) return;
  const today = localTodayIso();
  const dueCount = state.customers.filter((c) => c.next_contact_date && c.next_contact_date <= today).length;
  const btn = qs<HTMLButtonElement>("#dueBannerBtn");
  if (dueCount > 0) {
    btn.hidden = false;
    btn.innerHTML = `${renderIcon("calendar-clock", { size: 15 })}<span>${dueCount} לקוחות ליצירת קשר היום / באיחור</span>`;
  } else {
    btn.hidden = true;
  }

  const overdueChip = document.querySelector<HTMLButtonElement>('#mobileQuickDates button[data-qdate="overdue_today"]');
  if (overdueChip) {
    overdueChip.textContent = dueCount > 0 ? `באיחור והיום (${dueCount})` : "באיחור והיום";
  }
}

function readFilters(): TableFilters {
  return {
    name: qs<HTMLInputElement>("#filterName").value,
    phone: qs<HTMLInputElement>("#filterPhone").value,
    email: qs<HTMLInputElement>("#filterEmail").value,
    nextContact: qs<HTMLSelectElement>("#filterNextContact").value as NextContactFilter,
    status: qs<HTMLSelectElement>("#filterStatus").value,
    product: qs<HTMLSelectElement>("#filterProduct").value,
  };
}

function syncFilterControls(): void {
  const f = readFilters();
  const secondaryCount = [f.phone.trim(), f.email.trim(), f.status, f.product].filter(Boolean).length;
  const toggleBtn = qs<HTMLButtonElement>("#toggleFiltersBtn");
  toggleBtn.innerHTML = `${renderIcon("sliders", { size: 15 })}<span>${secondaryCount > 0 ? `סינון (${secondaryCount})` : "סינון"}</span>`;
  toggleBtn.classList.toggle("has-active", secondaryCount > 0);

  document.querySelectorAll<HTMLButtonElement>("#mobileQuickDates .qchip").forEach((chip) => {
    const active = (chip.dataset.qdate ?? "") === f.nextContact;
    chip.classList.toggle("on", active);
    chip.setAttribute("aria-pressed", String(active));
  });

  const mobileSort = qs<HTMLSelectElement>("#mobileSort");
  const sortVal = `${sortKey}:${sortDir}`;
  if (Array.from(mobileSort.options).some((o) => o.value === sortVal)) {
    mobileSort.value = sortVal;
  }
}

function hasActiveFilters(): boolean {
  return hasAnyFilter(readFilters());
}

function visibleCustomers(): Customer[] {
  if (!state) return [];
  return filterAndSortCustomers(
    state.customers,
    readFilters(),
    { key: sortKey, dir: sortDir },
    statusLabelMap(),
    localTodayIso(),
    addLocalDaysIso(7),
  );
}

function nextContactBadge(iso: string | null): string {
  if (!iso) return `<span class="muted">—</span>`;
  const today = localTodayIso();
  const formatted = fmtDateFull(iso);
  if (iso < today) {
    return `<span class="date-pill overdue" title="תאריך יצירת קשר עבר">באיחור · ${esc(formatted)}</span>`;
  }
  if (iso === today) {
    return `<span class="date-pill today" title="ליצירת קשר היום">היום · ${esc(formatted)}</span>`;
  }
  return `<span class="date-pill upcoming">${esc(formatted)}</span>`;
}

function nextContactUrgency(iso: string | null): "" | "is-overdue" | "is-today" {
  if (!iso) return "";
  const today = localTodayIso();
  if (iso < today) return "is-overdue";
  if (iso === today) return "is-today";
  return "";
}

function renderProductsCell(products: string[]): string {
  if (!state || products.length === 0) return `<span class="muted">—</span>`;
  return `<div class="prod-tags">${products
    .map((k) => `<span class="badge">${esc(state!.config.products[k]?.title || k)}</span>`)
    .join("")}</div>`;
}

function sortIndicatorHtml(key: SortKey): string {
  if (sortKey !== key) return "";
  return renderIcon(sortDir === "asc" ? "arrow-up" : "arrow-down", { size: 13 });
}

function sortHeaderAttr(key: SortKey): string {
  if (sortKey !== key) return "";
  return ` aria-sort="${sortDir === "asc" ? "ascending" : "descending"}"`;
}

function buildStatusOptions(customerStatus: string): string {
  const statuses = state?.config.statuses ?? [];
  const statusOptions = statuses
    .map(
      (s) =>
        `<option value="${esc(s.key)}" ${s.key === customerStatus ? "selected" : ""}>${esc(s.label)}</option>`,
    )
    .join("");
  const unknownStatusOpt =
    customerStatus && !statuses.some((s) => s.key === customerStatus)
      ? `<option value="${esc(customerStatus)}" selected>${esc(customerStatus)}</option>`
      : "";
  return `${unknownStatusOpt}${statusOptions}`;
}

function renderMobileCards(customers: Customer[]): string {
  if (customers.length === 0) {
    return `<div class="mobile-cards"><div class="no-results-card">לא נמצאו לקוחות התואמים לסינון</div></div>`;
  }
  const cards = customers
    .map((c) => {
      const urgency = nextContactUrgency(c.next_contact_date);
      const location = [c.city, c.address].filter(Boolean).join(" · ");
      const phoneHref = c.phone.replace(/[^\d+]/g, "");
      const prodsHtml =
        c.products.length > 0
          ? `<div class="prod-tags">${c.products
              .map((k) => `<span class="badge">${esc(state!.config.products[k]?.title || k)}</span>`)
              .join("")}</div>`
          : "";

      return `<article class="m-card ${urgency}">
        <div class="m-card-head">
          <div class="m-card-title">
            <button type="button" class="name-link m-name" data-act="edit" data-id="${c.id}">${esc(c.full_name)}</button>
            ${c.organization ? `<div class="sub-meta">${esc(c.organization)}</div>` : ""}
          </div>
          <div class="m-card-date">${c.next_contact_date ? nextContactBadge(c.next_contact_date) : ""}</div>
        </div>
        <div class="m-card-meta">
          <select class="status-inline" data-status-customer="${c.id}" aria-label="סטטוס עבור ${esc(c.full_name)}">
            ${buildStatusOptions(c.status)}
          </select>
          ${c.phone ? `<span class="m-meta-item num-cell">${renderIcon("phone", { size: 13 })}<span dir="ltr">${esc(c.phone)}</span></span>` : ""}
          ${location ? `<span class="m-meta-item">${renderIcon("map-pin", { size: 13 })}<span>${esc(location)}</span></span>` : ""}
          ${c.email ? `<span class="m-meta-item m-email">${renderIcon("mail", { size: 13 })}<span class="m-email-text" dir="ltr">${esc(c.email)}</span></span>` : ""}
          ${c.id_number ? `<span class="m-meta-item num-cell" dir="ltr">ת"ז/ח"פ: ${esc(c.id_number)}</span>` : ""}
        </div>
        ${prodsHtml}
        ${c.notes ? `<div class="m-notes">${esc(c.notes)}</div>` : ""}
        <div class="m-card-actions">
          ${c.phone ? `<a class="m-act-btn btn-call" href="tel:${esc(phoneHref)}" aria-label="התקשר ל-${esc(c.full_name)}">${renderIcon("phone", { size: 15 })}<span>התקשר</span></a>` : ""}
          <button type="button" class="m-act-btn btn-wa" data-act="wa" data-id="${c.id}" ${c.phone ? "" : "disabled"} aria-label="שלח וואטסאפ ל-${esc(c.full_name)}">${renderIcon("whatsapp", { size: 15 })}<span>וואטסאפ</span></button>
          <button type="button" class="m-act-btn btn-mail" data-act="mail" data-id="${c.id}" ${c.email ? "" : "disabled"} aria-label="שלח מייל ל-${esc(c.full_name)}">${renderIcon("mail", { size: 15 })}<span>מייל</span></button>
          <button type="button" class="m-act-btn btn-edit" data-act="edit" data-id="${c.id}" aria-label="פתח כרטיס לקוח של ${esc(c.full_name)}">${renderIcon("pencil", { size: 15 })}<span>כרטיס</span></button>
        </div>
      </article>`;
    })
    .join("");
  return `<div class="mobile-cards">${cards}</div>`;
}

function renderDesktopTable(customers: Customer[]): string {
  const rows = customers
    .map(
      (c) => `<tr data-customer-id="${c.id}">
        <td class="col-name">
          <button type="button" class="name-link" data-act="edit" data-id="${c.id}">${esc(c.full_name)}</button>
          ${c.organization ? `<div class="sub-meta">${esc(c.organization)}</div>` : ""}
        </td>
        <td dir="ltr" class="num-cell">${esc(c.id_number) || '<span class="muted">—</span>'}</td>
        <td dir="ltr" class="num-cell">${esc(c.phone) || '<span class="muted">—</span>'}</td>
        <td dir="ltr">${c.email ? `<a class="email-link" href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '<span class="muted">—</span>'}</td>
        <td class="col-addr">${esc(c.address) || '<span class="muted">—</span>'}</td>
        <td>${esc(c.city) || '<span class="muted">—</span>'}</td>
        <td>${nextContactBadge(c.next_contact_date)}</td>
        <td>
          <select class="status-inline" data-status-customer="${c.id}" aria-label="סטטוס עבור ${esc(c.full_name)}">
            ${buildStatusOptions(c.status)}
          </select>
        </td>
        <td class="col-prods">${renderProductsCell(c.products)}</td>
        <td class="col-actions">
          <div class="row-actions">
            <button type="button" class="icon-btn btn-wa" data-act="wa" data-id="${c.id}" ${c.phone ? "" : "disabled"} title="${c.phone ? "שלח וואטסאפ" : "אין טלפון"}" aria-label="שלח וואטסאפ ל-${esc(c.full_name)}">${renderIcon("whatsapp", { size: 16 })}</button>
            <button type="button" class="icon-btn btn-mail" data-act="mail" data-id="${c.id}" ${c.email ? "" : "disabled"} title="${c.email ? "שלח מייל ל-" + esc(c.email) : "אין אימייל"}" aria-label="שלח מייל ל-${esc(c.full_name)}">${renderIcon("mail", { size: 16 })}</button>
            <button type="button" class="icon-btn" data-act="edit" data-id="${c.id}" title="פתח כרטיס לקוח" aria-label="פתח כרטיס לקוח של ${esc(c.full_name)}">${renderIcon("pencil", { size: 15 })}</button>
          </div>
        </td>
      </tr>`,
    )
    .join("");

  return `
    <div class="table-card" tabindex="0" role="region" aria-labelledby="customersTableCaption">
      <table id="customersTable">
        <caption id="customersTableCaption" class="visually-hidden">רשימת לקוחות</caption>
        <thead>
          <tr>
            <th scope="col"${sortHeaderAttr("full_name")}><button type="button" class="th-sort" data-sort="full_name" aria-description="ניתן למיון"><span>שם מלא</span><span class="sort-icon" aria-hidden="true">${sortIndicatorHtml("full_name")}</span></button></th>
            <th scope="col">ת"ז/ח"פ</th>
            <th scope="col">טלפון</th>
            <th scope="col">כתובת מייל</th>
            <th scope="col">פרטי כתובת</th>
            <th scope="col">יישוב</th>
            <th scope="col"${sortHeaderAttr("next_contact_date")}><button type="button" class="th-sort" data-sort="next_contact_date" aria-description="ניתן למיון"><span>התאריך הבא ליצירת קשר</span><span class="sort-icon" aria-hidden="true">${sortIndicatorHtml("next_contact_date")}</span></button></th>
            <th scope="col"${sortHeaderAttr("status")}><button type="button" class="th-sort" data-sort="status" aria-description="ניתן למיון"><span>סטטוס</span><span class="sort-icon" aria-hidden="true">${sortIndicatorHtml("status")}</span></button></th>
            <th scope="col">מוצרים / מופעים</th>
            <th scope="col">פעולות</th>
          </tr>
        </thead>
        <tbody>${rows || `<tr><td colspan="10" class="no-results">לא נמצאו לקוחות התואמים לסינון</td></tr>`}</tbody>
      </table>
    </div>`;
}

function reorderDesktopTableInPlace(): boolean {
  const table = document.getElementById("customersTable") as HTMLTableElement | null;
  if (!table || mobileQuery.matches) return false;
  const tbody = table.tBodies[0] as (HTMLTableSectionElement & MovableParentNode) | undefined;
  if (!tbody) return false;

  const customers = visibleCustomers();
  const rowById = new Map<number, HTMLTableRowElement>();
  for (const row of Array.from(tbody.rows)) {
    const id = Number(row.dataset.customerId);
    if (Number.isFinite(id) && id > 0) rowById.set(id, row);
  }
  if (rowById.size !== customers.length || customers.some((c) => !rowById.has(c.id))) {
    return false;
  }

  for (const c of customers) {
    const row = rowById.get(c.id)!;
    if (typeof tbody.moveBefore === "function") {
      tbody.moveBefore(row, null);
    } else {
      tbody.appendChild(row);
    }
  }

  for (const btn of table.querySelectorAll<HTMLButtonElement>("thead button.th-sort")) {
    const key = btn.dataset.sort as SortKey | undefined;
    const th = btn.closest("th");
    const iconSlot = btn.querySelector<HTMLElement>(".sort-icon");
    if (!key || !th) continue;
    if (key === sortKey) {
      th.setAttribute("aria-sort", sortDir === "asc" ? "ascending" : "descending");
    } else {
      th.removeAttribute("aria-sort");
    }
    if (iconSlot) {
      iconSlot.innerHTML = sortIndicatorHtml(key);
    }
  }

  syncFilterControls();
  const dirLabel = sortDir === "asc" ? "סדר עולה" : "סדר יורד";
  announcePolite(`מוין לפי ${sortColumnLabel(sortKey)}, ${dirLabel}, ${customers.length} לקוחות`);
  return true;
}

function renderTable(): void {
  if (!state) return;
  syncFilterControls();
  const customers = visibleCustomers();
  const total = state.customers.length;
  const filtered = hasActiveFilters();

  qs<HTMLButtonElement>("#clearFiltersBtn").hidden = !filtered;
  qs("#tableCount").textContent = filtered
    ? `מציג ${customers.length} מתוך ${total} לקוחות`
    : `${total} לקוחות`;

  if (total === 0) {
    qs("#tableWrap").innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">${renderIcon("clipboard-list", { size: 32 })}</div>
        <h3>עדיין אין לקוחות במערכת</h3>
        <p>לחץ על "יצירת לקוח/ה" כדי להוסיף לקוח ראשון, או ייבא קובץ לקוחות קיים.</p>
        <button type="button" class="primary" data-act="create">${renderIcon("user-plus", { size: 16 })}<span>יצירת לקוח/ה</span></button>
      </div>`;
    return;
  }

  qs("#tableWrap").innerHTML = mobileQuery.matches
    ? renderMobileCards(customers)
    : renderDesktopTable(customers);
}

// ----------------------------------------------------------------- product chips
function renderProductChips(selected: string[]): void {
  if (!state) return;
  const selectedSet = new Set(selected);
  const entries = Object.entries(state.config.products);
  const container = qs("#productChips");
  if (entries.length === 0) {
    container.innerHTML = `<span class="muted">אין מוצרים עדיין – הוסף למטה</span>`;
    return;
  }
  container.innerHTML = entries
    .map(
      ([key, p]) => `
    <label class="prod-chip">
      <input type="checkbox" name="products" value="${esc(key)}" ${selectedSet.has(key) ? "checked" : ""}>
      <span>${esc(p.title)}</span>
    </label>`,
    )
    .join("");
}

function getSelectedProducts(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLInputElement>('#productChips input[type="checkbox"]:checked'),
  ).map((el) => el.value);
}

// ----------------------------------------------------------------- actions
async function sendWhatsapp(id: number): Promise<void> {
  const win = window.open("about:blank", "_blank");
  if (win) win.opener = null;
  try {
    const { url } = await api<{ url: string; customer: Customer }>("POST", `/api/customers/${id}/whatsapp`);
    if (win) win.location.href = url;
    else window.location.href = url;
    toast("וואטסאפ נפתח עם הודעה מוכנה – לחץ שליחה");
    await load();
  } catch (err) {
    win?.close();
    toast(err instanceof Error ? err.message : String(err), "error");
  }
}

async function sendMailAction(id: number): Promise<void> {
  try {
    const { mode, customer } = await api<{ mode: MessageMode; customer: Customer }>(
      "POST",
      `/api/customers/${id}/email`,
    );
    const days = state?.config.followup_days ?? 4;
    if (mode === "simulated") {
      toast(`מצב הדגמה: המייל ל${customer.full_name} נרשם (לא נשלח בפועל)`);
    } else {
      toast(`המייל נשלח ל${customer.full_name} · מעקב בעוד ${days} ימים`, "success");
    }
    await load();
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "error");
  }
}

function openCreate(): void {
  if (!state) return;
  editingId = null;
  const dlg = qs<HTMLDialogElement>("#editDlg");
  clearDialogFeedback(dlg);
  const f = qs<HTMLFormElement>("#editForm");
  f.reset();
  (f.elements.namedItem("status") as HTMLSelectElement).value = defaultStatusKey();
  renderProductChips([]);
  qs<HTMLInputElement>("#newProductInline").value = "";
  qs("#editTitle").textContent = "יצירת לקוח/ה";
  qs("#delBtn").hidden = true;
  qs("#logBox").hidden = true;
  qs("#followupDueWrap").hidden = true;
  dlg.showModal();
  (f.elements.namedItem("full_name") as HTMLInputElement).focus();
}

async function openEdit(id: number): Promise<void> {
  if (!state) return;
  const customer = state.customers.find((x) => x.id === id);
  if (!customer) return;
  editingId = id;
  const dlg = qs<HTMLDialogElement>("#editDlg");
  clearDialogFeedback(dlg);
  const f = qs<HTMLFormElement>("#editForm");
  f.reset();
  const fields: Array<keyof Customer> = [
    "full_name",
    "id_number",
    "phone",
    "email",
    "address",
    "city",
    "region",
    "organization",
    "status",
    "next_contact_date",
    "notes",
    "tags",
  ];
  for (const k of fields) {
    const el = f.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
    if (el) el.value = String(customer[k] ?? "");
  }
  const dueEl = f.elements.namedItem("followup_due_at") as HTMLInputElement;
  dueEl.value = (customer.followup_due_at || "").slice(0, 16);
  renderProductChips(customer.products);
  qs<HTMLInputElement>("#newProductInline").value = "";
  qs("#editTitle").textContent = `כרטיס לקוח – ${customer.full_name}`;
  qs("#delBtn").hidden = false;
  qs("#logBox").hidden = false;
  qs("#followupDueWrap").hidden = false;
  qs<HTMLDetailsElement>("#logBox").open = false;

  qs("#logList").innerHTML = "<div>טוען…</div>";
  dlg.showModal();

  try {
    const log = await api<MessageLogEntry[]>("GET", `/api/customers/${id}/log`);
    const channelLabel: Record<MessageChannel, string> = {
      whatsapp: "וואטסאפ",
      email: "מייל",
      followup: "מייל מעקב",
    };
    const modeLabel: Record<MessageMode, string> = {
      sent: "נשלח",
      simulated: "הדגמה",
      failed: "נכשל",
      opened: "נפתח",
    };
    qs("#logList").innerHTML = log.length
      ? log
          .map(
            (m) =>
              `<div><b>${channelLabel[m.channel]}</b> · ${modeLabel[m.mode]} · ${new Date(m.sent_at).toLocaleString("he-IL")}${m.error ? `<br><small>${esc(m.error)}</small>` : ""}</div>`,
          )
          .join("")
      : "<div>עדיין לא נשלחו הודעות</div>";
  } catch {
    qs("#logList").innerHTML = "<div>לא ניתן לטעון היסטוריית הודעות</div>";
  }
}

async function addInlineProduct(): Promise<void> {
  const input = qs<HTMLInputElement>("#newProductInline");
  const btn = qs<HTMLButtonElement>("#addProductInlineBtn");
  const title = input.value.trim();
  if (!title || !state) return;
  await withBusy(btn, async () => {
    try {
      const saved = await api<ProductConfig>("POST", "/api/settings/products", { title });
      const currentSelected = getSelectedProducts();
      if (!currentSelected.includes(saved.key)) {
        currentSelected.push(saved.key);
      }
      state!.config.products[saved.key] = { title: saved.title };
      const filterProduct = qs<HTMLSelectElement>("#filterProduct");
      const keepFilterProd = filterProduct.value;
      filterProduct.innerHTML =
        `<option value="">מוצר / מופע: הכל</option>` +
        Object.entries(state!.config.products)
          .map(([k, p]) => `<option value="${esc(k)}">${esc(p.title)}</option>`)
          .join("");
      if (keepFilterProd && keepFilterProd in state!.config.products) {
        filterProduct.value = keepFilterProd;
      }
      input.value = "";
      renderProductChips(currentSelected);
      toast(`המוצר "${saved.title}" נוסף ונבחר`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    }
  });
}

// ------------------------------------------------------------------ events
const settingsController = initSettingsDialog(load);
initImportDialog(load);

mobileQuery.addEventListener("change", () => {
  if (state) renderTable();
});

qs("#newCustomerBtn").addEventListener("click", openCreate);

qs("#manageStatusesShortcut").addEventListener("click", () => {
  void settingsController.open("statuses");
});

qs("#toggleFiltersBtn").addEventListener("click", () => {
  const box = qs("#extraFilters");
  const open = box.classList.toggle("open");
  qs("#toggleFiltersBtn").setAttribute("aria-expanded", String(open));
});

qs("#mobileQuickDates").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("button[data-qdate]");
  if (!btn) return;
  qs<HTMLSelectElement>("#filterNextContact").value = btn.dataset.qdate ?? "";
  renderTable();
});

qs<HTMLSelectElement>("#mobileSort").addEventListener("change", (e) => {
  const [k, d] = (e.currentTarget as HTMLSelectElement).value.split(":");
  if (k && (d === "asc" || d === "desc")) {
    sortKey = k as SortKey;
    sortDir = d;
    if (!reorderDesktopTableInPlace()) {
      renderTable();
    }
  }
});

qs("#dueBannerBtn").addEventListener("click", () => {
  qs<HTMLSelectElement>("#filterNextContact").value = "overdue_today";
  sortKey = "next_contact_date";
  sortDir = "asc";
  renderTable();
});

for (const id of ["#filterName", "#filterPhone", "#filterEmail"]) {
  qs<HTMLInputElement>(id).addEventListener("input", renderTable);
}
for (const id of ["#filterNextContact", "#filterStatus", "#filterProduct"]) {
  qs<HTMLSelectElement>(id).addEventListener("change", renderTable);
}

qs("#clearFiltersBtn").addEventListener("click", () => {
  qs<HTMLInputElement>("#filterName").value = "";
  qs<HTMLInputElement>("#filterPhone").value = "";
  qs<HTMLInputElement>("#filterEmail").value = "";
  qs<HTMLSelectElement>("#filterNextContact").value = "";
  qs<HTMLSelectElement>("#filterStatus").value = "";
  qs<HTMLSelectElement>("#filterProduct").value = "";
  renderTable();
});

qs("#addProductInlineBtn").addEventListener("click", () => void addInlineProduct());
qs<HTMLInputElement>("#newProductInline").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (e.isComposing || e.keyCode === 229) {
      return;
    }
    void addInlineProduct();
  }
});

document.addEventListener("click", async (e) => {
  const target = e.target as HTMLElement | null;
  const btn = target?.closest<HTMLButtonElement>("button");
  if (!btn) return;

  if (btn.dataset.sort) {
    const nextKey = btn.dataset.sort as SortKey;
    if (sortKey === nextKey) {
      sortDir = sortDir === "asc" ? "desc" : "asc";
    } else {
      sortKey = nextKey;
      sortDir = "asc";
    }
    if (!reorderDesktopTableInPlace()) {
      renderTable();
    }
    return;
  }

  if (btn.dataset.dateOffset !== undefined) {
    const input = qs<HTMLFormElement>("#editForm").elements.namedItem("next_contact_date") as HTMLInputElement;
    input.value = applyDatePreset(btn.dataset.dateOffset);
    return;
  }

  const id = Number(btn.dataset.id);
  if (btn.dataset.act === "create") openCreate();
  else if (btn.dataset.act === "wa") await sendWhatsapp(id);
  else if (btn.dataset.act === "mail") await sendMailAction(id);
  else if (btn.dataset.act === "edit") await openEdit(id);
  else if (btn.dataset.read) {
    await api("POST", "/api/notifications/read", { id: Number(btn.dataset.read) });
    await load();
  }
});

document.addEventListener("change", async (e) => {
  const sel = (e.target as HTMLElement | null)?.closest<HTMLSelectElement>("select[data-status-customer]");
  if (!sel) return;
  const customerId = Number(sel.dataset.statusCustomer);
  try {
    await api<Customer>("PUT", `/api/customers/${customerId}`, { status: sel.value });
    toast("הסטטוס עודכן", "success");
    await load();
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "error");
    await load();
  }
});

qs<HTMLButtonElement>("#runNow").addEventListener("click", async (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  await withBusy(btn, async () => {
    try {
      await api("POST", "/api/run-followups");
      toast("הבדיקה הושלמה", "success");
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    }
  });
});

qs<HTMLFormElement>("#editForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const fd = new FormData(form);
  const payload: Record<string, unknown> = {
    full_name: String(fd.get("full_name") ?? ""),
    id_number: String(fd.get("id_number") ?? ""),
    phone: String(fd.get("phone") ?? ""),
    email: String(fd.get("email") ?? ""),
    address: String(fd.get("address") ?? ""),
    city: String(fd.get("city") ?? ""),
    region: String(fd.get("region") ?? ""),
    organization: String(fd.get("organization") ?? ""),
    status: String(fd.get("status") ?? ""),
    products: getSelectedProducts(),
    next_contact_date: String(fd.get("next_contact_date") ?? "") || null,
    tags: String(fd.get("tags") ?? ""),
    notes: String(fd.get("notes") ?? ""),
  };
  if (editingId !== null) {
    payload.followup_due_at = String(fd.get("followup_due_at") ?? "") || null;
  }

  await withFormBusy(form, async () => {
    try {
      const wasCreate = editingId === null;
      if (wasCreate) {
        await api<Customer>("POST", "/api/customers", payload);
      } else {
        await api<Customer>("PUT", `/api/customers/${editingId}`, payload);
      }
      qs<HTMLDialogElement>("#editDlg").close();
      toast(wasCreate ? "הלקוח נוסף" : "השינויים נשמרו", "success");
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    }
  });
});

qs<HTMLButtonElement>("#delBtn").addEventListener("click", async (e) => {
  if (editingId === null) return;
  const btn = e.currentTarget as HTMLButtonElement;
  const customer = state?.customers.find((c) => c.id === editingId);
  const confirmed = await confirmAction({
    title: "מחיקת לקוח",
    message: customer ? `למחוק את "${customer.full_name}" לצמיתות?` : "למחוק את הלקוח לצמיתות?",
    confirmLabel: "מחק לקוח",
  });
  if (!confirmed) return;
  await withBusy(btn, async () => {
    try {
      await api("DELETE", `/api/customers/${editingId}`);
      qs<HTMLDialogElement>("#editDlg").close();
      toast("הלקוח נמחק", "success");
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    }
  });
});

function shouldSkipBackgroundRefresh(): boolean {
  if (document.hidden) return true;
  if (document.querySelector("dialog[open]")) return true;
  const tableWrap = document.getElementById("tableWrap");
  if (tableWrap && document.activeElement && tableWrap.contains(document.activeElement)) {
    return true;
  }
  return false;
}

void load();
window.setInterval(() => {
  if (!shouldSkipBackgroundRefresh()) {
    void load();
  }
}, 60_000);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && Date.now() - lastLoadedAt >= 60_000 && !shouldSkipBackgroundRefresh()) {
    void load();
  }
});
