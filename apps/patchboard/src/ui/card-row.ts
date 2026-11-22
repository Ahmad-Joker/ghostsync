import type { PreparedAttachment } from "@ghostsync/attachments/browser";
import { LIMITS, type Card } from "../model/adapters.js";
import { attachmentCountText, type AttachmentView } from "../model/attachments.js";
import type { Placed } from "../model/ordering.js";
import { COLUMNS, COLUMN_LABEL, type ColumnId } from "../model/placement.js";
import type { InvalidRow } from "../model/read-model.js";
import type { SessionController } from "../session/session-controller.js";
import { AttachmentList, AttachmentPicker } from "./attachments.js";
import { h } from "./h.js";

const cap = (s: string, n: number): string => {
  const points = Array.from(s);
  return points.length > n ? `${points.slice(0, n - 1).join("")}\u2026` : s;
};

type Btn = HTMLButtonElement;

/** A persistent <li> for one valid card. It is updated in place so an open edit form keeps its DOM node and focus. */
export class CardRow {
  readonly el: HTMLLIElement;
  card: Card | undefined;
  private readonly titleEl = h("span", { "data-testid": "card-title", class: "card-title" });
  private readonly notesEl = h("p", { "data-testid": "card-notes", class: "card-notes" });
  private readonly countEl = h("p", { "data-testid": "card-attachment-count", class: "gs-attach-count", hidden: true });
  private readonly attachments: AttachmentList;
  private picker: AttachmentPicker | undefined;
  private readonly actions = h("div", { class: "actions" });
  private readonly confirm = h("div", { class: "actions", hidden: true });
  private readonly buttons = new Map<string, Btn>();
  private readonly confirmDelete: Btn;
  private readonly keepCard: Btn;
  private form: HTMLFormElement | undefined;
  private formButtons: { save: Btn; cancel: Btn } | undefined;
  private baseline: { title: string; notes: string } | undefined;
  private formError: HTMLElement | undefined;
  private editable = true;
  private confirming = false;

  constructor(
    private readonly c: SessionController,
    readonly id: string,
  ) {
    const mk = (action: string, text: string, onclick: () => void): Btn => {
      const b = h("button", { type: "button", class: action === "delete" ? "gs-btn--danger" : action === "edit" ? "gs-btn--quiet" : "", "data-action": action, onclick }, text);
      this.buttons.set(action, b);
      return b;
    };
    for (const col of COLUMNS) {
      this.actions.append(mk(`move-${col}`, `Move to ${COLUMN_LABEL[col]}`, () => this.c.move(this.id, col)));
    }
    this.actions.append(
      mk("up", "Move up", () => this.c.reorder(this.id, -1)),
      mk("down", "Move down", () => this.c.reorder(this.id, 1)),
      mk("edit", "Edit card", () => this.openEdit()),
      mk("delete", "Delete card", () => this.askDelete()),
    );
    this.confirmDelete = h("button", { type: "button", class: "gs-btn--danger", "data-action": "confirm-delete", onclick: () => this.c.deleteCard(this.id) }, "Confirm delete");
    this.keepCard = h("button", { type: "button", "data-action": "keep", onclick: () => this.stopConfirm(true) }, "Keep card");
    this.confirm.append(
      h("p", { class: "gs-help-text pb-confirm-text" }, "Delete removes this card from the board. Share a capsule to remove it on other devices too."),
      this.confirmDelete,
      this.keepCard,
    );
    this.attachments = new AttachmentList(this.c, () => this.buttons.get("edit"));
    this.el = h(
      "li",
      { "data-card-id": id, tabindex: "-1", class: "card" },
      h("div", { class: "card-head" }, this.titleEl),
      this.notesEl,
      this.countEl,
      this.attachments.root,
      this.actions,
      this.confirm,
    );
  }

  get editing(): boolean {
    return this.form !== undefined;
  }

  fill(p: Placed, editable: boolean, attachments: ReadonlyArray<AttachmentView> = []): void {
    const { card } = p;
    this.card = card;
    this.editable = editable;
    this.el.setAttribute("data-column", p.column);
    this.el.setAttribute("data-placement", card.placement);
    this.el.setAttribute("aria-label", `Card: ${card.title}`);
    if (this.titleEl.textContent !== card.title) this.titleEl.textContent = card.title;
    if (this.notesEl.textContent !== card.notes) this.notesEl.textContent = card.notes;
    this.notesEl.hidden = card.notes === "";
    this.countEl.hidden = attachments.length === 0;
    this.countEl.textContent = attachments.length === 0 ? "" : attachmentCountText(attachments.length);
    this.attachments.fill(attachments, editable);
    this.picker?.update();
    const label = (a: string): string => `${a}: ${card.title}`;
    for (const [action, b] of this.buttons) {
      const text = b.textContent ?? "";
      b.setAttribute("aria-label", label(text));
      b.disabled = !editable;
      if (action.startsWith("move-")) b.hidden = action === `move-${p.column}`;
    }
    this.confirmDelete.setAttribute("aria-label", label("Confirm delete"));
    this.keepCard.setAttribute("aria-label", label("Keep card"));
    this.confirmDelete.disabled = !editable;
    if (this.formButtons !== undefined) {
      this.formButtons.save.setAttribute("aria-label", label("Save card"));
      this.formButtons.cancel.setAttribute("aria-label", label("Cancel edit"));
    }
  }

  /** Disable up/down at the ends of the column. */
  setEnds(first: boolean, last: boolean): void {
    const up = this.buttons.get("up");
    const down = this.buttons.get("down");
    if (up !== undefined) {
      up.disabled = !this.editable || first;
      up.title = up.disabled ? (first ? "Already at the top of this column." : "Editing is unavailable right now.") : "";
    }
    if (down !== undefined) {
      down.disabled = !this.editable || last;
      down.title = down.disabled ? (last ? "Already at the bottom of this column." : "Editing is unavailable right now.") : "";
    }
  }

  action(name: string): HTMLButtonElement | undefined {
    const b = this.buttons.get(name);
    return b !== undefined && !b.disabled && !b.hidden && !this.actions.hidden ? b : undefined;
  }

  private syncMode(): void {
    this.actions.hidden = this.editing || this.confirming;
    this.confirm.hidden = !this.confirming || this.editing;
  }

  private askDelete(): void {
    this.confirming = true;
    this.syncMode();
    this.keepCard.focus();
  }

  private stopConfirm(refocus: boolean): void {
    this.confirming = false;
    this.syncMode();
    if (refocus) this.buttons.get("delete")?.focus();
  }

  private openEdit(): void {
    if (this.card === undefined || this.form !== undefined) return;
    this.baseline = { title: this.card.title, notes: this.card.notes };
    const title = h("input", { id: `t-${this.id}`, type: "text", name: "title", maxlength: String(LIMITS.title), autocomplete: "off", value: this.baseline.title });
    const notes = h("textarea", { id: `n-${this.id}`, name: "notes", rows: "3", maxlength: String(LIMITS.notes) });
    notes.value = this.baseline.notes;
    title.value = this.baseline.title;
    const save = h("button", { type: "submit", class: "gs-btn--primary" }, "Save card");
    const cancel = h("button", { type: "button", onclick: () => this.closeEdit(true) }, "Cancel edit");
    this.formError = h("p", { role: "alert", class: "error-text" });
    this.picker = new AttachmentPicker(this.c, `edit-${this.id}`, "edit-attach");
    this.picker.update();
    this.formButtons = { save, cancel };
    this.form = h(
      "form",
      {
        "data-testid": "card-edit-form",
        onsubmit: (e: Event) => {
          e.preventDefault();
          this.submit(title, notes);
        },
      },
      h("div", { class: "pb-field" }, h("label", { for: title.id }, "Title"), title),
      h("div", { class: "pb-field" }, h("label", { for: notes.id }, "Notes"), notes),
      this.picker.root,
      this.formError,
      h("div", { class: "actions" }, save, cancel),
    );
    this.el.append(this.form);
    this.syncMode();
    if (this.card !== undefined) {
      save.setAttribute("aria-label", `Save card: ${this.card.title}`);
      cancel.setAttribute("aria-label", `Cancel edit: ${this.card.title}`);
    }
    title.focus();
  }

  private submit(title: HTMLInputElement, notes: HTMLTextAreaElement): void {
    const base = this.baseline;
    if (base === undefined) return;
    const draftTitle = title.value.trim();
    if (draftTitle === "") {
      if (this.formError !== undefined) this.formError.textContent = "Enter a title.";
      return;
    }
    const changes: { title?: string; notes?: string } = {};
    if (draftTitle !== base.title) changes.title = draftTitle;
    if (notes.value !== base.notes) changes.notes = notes.value;
    const files = this.picker?.prepared ?? [];
    if (Object.keys(changes).length === 0 && files.length === 0) {
      this.closeEdit(true);
      return;
    }
    if (Object.keys(changes).length > 0) {
      this.c.saveCard(this.id, changes);
      // Keep the draft open when the edit failed or the card is gone, so nothing typed is lost.
      if (this.c.editError !== undefined || this.c.notice !== undefined) return;
    }
    if (files.length > 0) void this.attach(files, draftTitle, notes.value);
    else this.closeEdit(true);
  }

  /** Store the chosen files and add their references. The form stays open, with the reason, if that fails. */
  private async attach(files: ReadonlyArray<PreparedAttachment>, title: string, notes: string): Promise<void> {
    const picker = this.picker;
    if (picker === undefined) return;
    const r = await this.c.attachToCard(this.id, files);
    if (this.picker !== picker) return;
    if (!r.ok) {
      picker.showProblem(r.message);
      return;
    }
    // The text just saved is now the baseline of the open form.
    this.baseline = { title, notes };
    picker.clear(true);
    if (r.notes.length > 0) picker.showProblem(r.notes.join(" "));
    else this.closeEdit(true);
  }

  closeEdit(refocus: boolean): void {
    this.form?.remove();
    this.form = undefined;
    this.picker = undefined;
    this.formButtons = undefined;
    this.formError = undefined;
    this.baseline = undefined;
    this.syncMode();
    if (refocus) this.buttons.get("edit")?.focus();
  }
}

function labelOf(row: InvalidRow): string {
  const t = row.fields["title"];
  return cap(typeof t === "string" && t !== "" ? t : row.id, 80);
}

/** A persistent <li> for one incomplete card. Offers only Restore and Discard. */
export class IncompleteRow {
  readonly el: HTMLLIElement;
  private readonly fieldsEl = h("div", { class: "invalid-fields" });
  private readonly restore: Btn;
  private readonly discard: Btn;
  private readonly confirmDiscard: Btn;
  private readonly keep: Btn;
  private readonly confirm = h("div", { class: "actions", hidden: true });
  private readonly actions = h("div", { class: "actions" });

  constructor(
    private readonly c: SessionController,
    readonly id: string,
  ) {
    this.restore = h("button", { type: "button", class: "gs-btn--primary", onclick: () => this.c.restoreInvalid(this.id) }, "Restore card");
    this.discard = h("button", { type: "button", onclick: () => this.setConfirm(true, true) }, "Discard card");
    this.confirmDiscard = h("button", { type: "button", class: "gs-btn--danger", onclick: () => this.c.discardInvalid(this.id) }, "Confirm discard");
    this.keep = h("button", { type: "button", onclick: () => this.setConfirm(false, true) }, "Keep incomplete card");
    this.actions.append(this.restore, this.discard);
    this.confirm.append(
      h("p", { class: "gs-help-text pb-confirm-text" }, "Discarding permanently removes this incomplete card. This cannot be undone."),
      this.confirmDiscard,
      this.keep,
    );
    this.el = h(
      "li",
      { "data-card-id": id, "data-invalid": "true", class: "card invalid", tabindex: "-1" },
      h("strong", {}, "Conflicted or incomplete card"),
      this.fieldsEl,
      h("p", { class: "gs-help-text" }, "Restore puts a repaired copy in To do. Discard removes it from this device."),
      this.actions,
      this.confirm,
    );
  }

  private setConfirm(on: boolean, focus: boolean): void {
    this.actions.hidden = on;
    this.confirm.hidden = !on;
    if (focus) (on ? this.keep : this.discard).focus();
  }

  fill(row: InvalidRow, editable: boolean): void {
    const label = labelOf(row);
    this.fieldsEl.textContent = "";
    for (const [k, v] of Object.entries(row.fields)) {
      this.fieldsEl.append(h("div", { class: "field-line" }, `${cap(k, 80)}: ${cap(String(v), 200)}`));
    }
    const pairs: Array<[Btn, string, string]> = [
      [this.restore, "Restore card", ""],
      [this.discard, "Discard card", ""],
      [this.confirmDiscard, "Confirm discard", ""],
      [this.keep, "Keep incomplete card", ""],
    ];
    for (const [b, name] of pairs) {
      b.setAttribute("aria-label", `${name}: ${label}`);
      b.disabled = !editable;
    }
  }
}
