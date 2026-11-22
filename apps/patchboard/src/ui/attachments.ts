import { boundReferences, formatBytes, overflowLine, typeLabelOfName } from "@ghostsync/attachments";
import { prepareAttachments, type PreparedAttachment } from "@ghostsync/attachments/browser";
import {
  ATTACH_HELP,
  ATTACH_LABEL,
  ATTACH_LIMITS,
  EXPORT_SIZE_WARN_BYTES,
  REMOVE_CONFIRM_TEXT,
  UNAVAILABLE_GUIDANCE,
  UNAVAILABLE_STATUS,
  exportSizeLine,
  type AttachmentView,
} from "../model/attachments.js";
import type { SessionController } from "../session/session-controller.js";
import { clear, h } from "./h.js";

interface SelectedRow {
  readonly key: number;
  readonly name: string;
  readonly prepared?: PreparedAttachment;
  readonly message?: string;
}

/** Accept hint only. The type is always re-checked from the file's bytes. */
const ACCEPT = ".png,.jpg,.jpeg,.webp,.pdf,.txt,.md,.markdown,.csv,.json,.docx,.xlsx,.pptx";

/**
 * "Attach files" control: a real file input, the helper text and the list of selected files with their own Remove
 * button and any error beside the file. The list is updated in place and the input is never re-created, so typed
 * text and focus elsewhere in the form are untouched while the selection changes.
 */
export class AttachmentPicker {
  readonly root: HTMLElement;
  readonly input: HTMLInputElement;
  private readonly list = h("ul", { class: "gs-attach-list gs-attach-selected", "data-testid": "attach-selected" });
  private readonly status = h("p", { role: "status", class: "gs-attach-note", "data-testid": "attach-status" });
  private readonly problem = h("p", { role: "alert", class: "gs-attach-error", "data-testid": "attach-problem", hidden: true });
  private readonly sizeLine = h("p", { class: "gs-attach-note gs-attach-warn", "data-testid": "attachment-export-size", hidden: true });
  private rows: SelectedRow[] = [];
  private seq = 0;

  constructor(
    private readonly c: SessionController,
    idPrefix: string,
    testPrefix: string,
    /** Whether this picker also shows the board-wide export-size line. */
    private readonly showsSize = false,
  ) {
    this.input = h("input", {
      id: `${idPrefix}-files`,
      type: "file",
      multiple: true,
      accept: ACCEPT,
      "data-testid": `${testPrefix}-input`,
      "aria-describedby": `${idPrefix}-help ${idPrefix}-limits`,
      onchange: () => {
        const files = Array.from(this.input.files ?? []);
        // Clear the native selection so the same file can be chosen again after a Remove.
        this.input.value = "";
        if (files.length > 0) void this.addFiles(files);
      },
    });
    this.root = h(
      "div",
      { class: "gs-attach", "data-testid": `${testPrefix}-picker` },
      h("label", { for: this.input.id }, ATTACH_LABEL),
      this.input,
      h("p", { id: `${idPrefix}-help`, class: "gs-attach-note" }, ATTACH_HELP),
      h("p", { id: `${idPrefix}-limits`, class: "gs-attach-note" }, ATTACH_LIMITS),
      this.sizeLine,
      this.problem,
      this.status,
      this.list,
    );
  }

  /** The accepted files, in the order they were chosen. */
  get prepared(): ReadonlyArray<PreparedAttachment> {
    const out: PreparedAttachment[] = [];
    for (const r of this.rows) if (r.prepared !== undefined) out.push(r.prepared);
    return out;
  }

  /** Forget the selection. `keepRejected` leaves the not-added files visible so they are never silently dropped. */
  clear(keepRejected = false): void {
    this.rows = keepRejected ? this.rows.filter((r) => r.prepared === undefined) : [];
    this.problem.hidden = true;
    this.status.textContent = "";
    this.render();
  }

  /** A problem that applies to the whole selection (storing failed, limit reached). Beside the Attach control. */
  showProblem(message: string | undefined): void {
    this.problem.hidden = message === undefined || message === "";
    this.problem.textContent = message ?? "";
  }

  update(): void {
    this.input.disabled = this.c.phase !== "ready";
    const total = this.c.attachmentTotalBytes;
    const warn = this.showsSize && total > EXPORT_SIZE_WARN_BYTES;
    this.sizeLine.hidden = !warn;
    this.sizeLine.textContent = warn ? exportSizeLine(total) : "";
  }

  private async addFiles(files: ReadonlyArray<File>): Promise<void> {
    this.showProblem(undefined);
    this.status.textContent = files.length === 1 ? "Checking 1 file..." : `Checking ${files.length} files...`;
    const existing = this.c.attachmentCount + this.prepared.length;
    const results = await prepareAttachments(files, existing);
    let ready = 0;
    let refused = 0;
    for (const r of results) {
      if (r.ok) {
        if (this.rows.some((row) => row.prepared?.sha256 === r.prepared.sha256)) {
          refused += 1;
          this.rows.push({ key: ++this.seq, name: r.prepared.name, message: `${r.prepared.name} is already selected.` });
        } else {
          ready += 1;
          this.rows.push({ key: ++this.seq, name: r.prepared.name, prepared: r.prepared });
        }
      } else {
        refused += 1;
        this.rows.push({ key: ++this.seq, name: r.name, message: r.message });
      }
    }
    const readyText = ready === 1 ? "1 file ready" : `${ready} files ready`;
    this.status.textContent = refused === 0 ? `${readyText}.` : `${readyText}. ${refused === 1 ? "1 file was" : `${refused} files were`} not added: see the list.`;
    this.render();
  }

  private remove(key: number): void {
    const at = this.rows.findIndex((r) => r.key === key);
    if (at < 0) return;
    this.rows.splice(at, 1);
    this.render();
    const next = this.list.querySelectorAll<HTMLButtonElement>("button")[Math.min(at, this.rows.length - 1)];
    (next ?? this.input).focus();
  }

  private render(): void {
    clear(this.list);
    for (const r of this.rows) {
      const ok = r.prepared !== undefined;
      const meta = ok ? `${formatBytes(r.prepared.size)} \u00b7 ${typeLabelOfName(r.name)}` : "Not added";
      const remove = h(
        "button",
        {
          type: "button",
          class: "gs-btn--quiet",
          "aria-label": `Remove selected file: ${r.name}`,
          onclick: () => this.remove(r.key),
        },
        "Remove",
      );
      this.list.append(
        h(
          "li",
          { class: "gs-attach-row", "data-state": ok ? "ready" : "error", "data-testid": "attach-selected-row" },
          h("span", { class: "gs-attach-name" }, r.name),
          h("span", { class: "gs-attach-meta" }, meta),
          remove,
          r.message !== undefined ? h("p", { role: "alert", class: "gs-attach-error", "data-testid": "attach-row-error" }, r.message) : null,
        ),
      );
    }
  }
}

class ListRow {
  readonly el: HTMLLIElement;
  private readonly nameEl = h("span", { class: "gs-attach-name", "data-testid": "attachment-name" });
  private readonly metaEl = h("span", { class: "gs-attach-meta" });
  private readonly stateEl = h("span", { class: "gs-attach-state" });
  private readonly guidanceEl = h("p", { class: "gs-attach-note", hidden: true }, UNAVAILABLE_GUIDANCE);
  private readonly download: HTMLButtonElement;
  private readonly remove: HTMLButtonElement;
  private readonly confirmBtn: HTMLButtonElement;
  private readonly keepBtn: HTMLButtonElement;
  private readonly actions = h("div", { class: "gs-attach-actions" });
  private readonly confirmBox = h("div", { class: "gs-attach-actions", hidden: true });
  private confirming = false;
  private current: AttachmentView | undefined;

  constructor(
    private readonly c: SessionController,
    readonly id: string,
    private readonly neighbourFocus: (self: ListRow) => HTMLElement | undefined,
  ) {
    this.download = h("button", { type: "button", "data-testid": "attachment-download", onclick: () => void this.c.downloadAttachment(this.id) }, "Download");
    this.remove = h(
      "button",
      { type: "button", class: "gs-btn--quiet", "data-testid": "attachment-remove", onclick: () => this.setConfirming(true) },
      "Remove",
    );
    this.confirmBtn = h(
      "button",
      { type: "button", class: "gs-btn--danger", "data-testid": "attachment-confirm-remove", onclick: () => this.confirmRemove() },
      "Confirm remove",
    );
    this.keepBtn = h("button", { type: "button", "data-testid": "attachment-keep", onclick: () => this.setConfirming(false) }, "Keep");
    this.actions.append(this.download, this.remove);
    this.confirmBox.append(h("p", { class: "gs-attach-note gs-attach-confirm-text" }, REMOVE_CONFIRM_TEXT), this.confirmBtn, this.keepBtn);
    this.el = h(
      "li",
      { class: "gs-attach-row", tabindex: "-1", "data-testid": "attachment-row", "data-attachment-id": id },
      this.nameEl,
      this.metaEl,
      this.stateEl,
      this.guidanceEl,
      this.actions,
      this.confirmBox,
    );
  }

  get removeButton(): HTMLButtonElement {
    return this.remove;
  }

  private setConfirming(on: boolean): void {
    this.confirming = on;
    this.actions.hidden = on;
    this.confirmBox.hidden = !on;
    (on ? this.keepBtn : this.remove).focus();
  }

  private confirmRemove(): void {
    const next = this.neighbourFocus(this);
    this.c.removeAttachmentRef(this.id);
    next?.focus();
  }

  fill(v: AttachmentView, editable: boolean): void {
    this.current = v;
    const name = v.name;
    if (this.nameEl.textContent !== name) this.nameEl.textContent = name;
    this.metaEl.textContent = `${formatBytes(v.size)} \u00b7 ${v.typeLabel}`;
    this.el.setAttribute("data-available", v.available ? "true" : "false");
    this.stateEl.textContent = v.available ? "Stored on this device." : UNAVAILABLE_STATUS;
    this.guidanceEl.hidden = v.available;
    // A button that is about to be disabled must not hold focus, or focus falls back to the page.
    if (!v.available && document.activeElement === this.download) this.el.focus();
    this.download.disabled = !v.available;
    this.download.setAttribute("aria-label", `Download attachment: ${name}`);
    this.remove.setAttribute("aria-label", `Remove attachment: ${name}`);
    this.remove.disabled = !editable;
    this.confirmBtn.setAttribute("aria-label", `Confirm remove attachment: ${name}`);
    this.confirmBtn.disabled = !editable;
    this.keepBtn.setAttribute("aria-label", `Keep attachment: ${name}`);
    this.actions.hidden = this.confirming;
    this.confirmBox.hidden = !this.confirming;
  }

  get view(): AttachmentView | undefined {
    return this.current;
  }
}

/** The attachments of one card: persistent rows, updated in place so a pending Remove confirmation keeps its focus. */
export class AttachmentList {
  readonly root: HTMLElement;
  private readonly ul = h("ul", { class: "gs-attach-list", "data-testid": "attachment-list" });
  private readonly overflow = h("p", { class: "gs-attach-note", "data-testid": "attachment-overflow", hidden: true });
  private readonly rows = new Map<string, ListRow>();
  private order: ListRow[] = [];

  constructor(
    private readonly c: SessionController,
    private readonly fallbackFocus: () => HTMLElement | undefined,
  ) {
    this.root = h("div", { class: "gs-attach-block", hidden: true }, this.ul, this.overflow);
  }

  fill(views: ReadonlyArray<AttachmentView>, editable: boolean): void {
    const { shown, hiddenCount } = boundReferences(views);
    this.root.hidden = views.length === 0;
    const keep = new Set(shown.map((v) => v.id));
    for (const [id, row] of this.rows) {
      if (!keep.has(id)) {
        row.el.remove();
        this.rows.delete(id);
      }
    }
    this.order = [];
    let prev: Element | null = null;
    for (const v of shown) {
      let row = this.rows.get(v.id);
      if (row === undefined) {
        row = new ListRow(this.c, v.id, (self) => this.neighbour(self));
        this.rows.set(v.id, row);
      }
      row.fill(v, editable);
      const current: Element | null = prev === null ? this.ul.firstElementChild : prev.nextElementSibling;
      if (current !== row.el) {
        const active = document.activeElement;
        this.ul.insertBefore(row.el, current);
        if (active instanceof HTMLElement && active !== document.activeElement && row.el.contains(active)) active.focus();
      }
      prev = row.el;
      this.order.push(row);
    }
    this.overflow.hidden = hiddenCount === 0;
    this.overflow.textContent = hiddenCount === 0 ? "" : overflowLine(hiddenCount);
  }

  /** Where focus goes after a row is removed: the next row's Remove button, the previous one, or the card's own control. */
  private neighbour(self: ListRow): HTMLElement | undefined {
    const at = this.order.indexOf(self);
    const other = this.order[at + 1] ?? this.order[at - 1];
    return other?.removeButton ?? this.fallbackFocus();
  }
}
