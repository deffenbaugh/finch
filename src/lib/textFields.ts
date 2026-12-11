/**
 * Text typed into Finch stays exactly as typed: the Mac's automatic capitalization and autocorrect
 * (which turned "concentration (nM)" into "Concentration (nM)" in axis titles) are switched off for
 * every text field, including ones created later, the moment it gets focus.
 */
export function markPlainTextField(el: Element | null) {
  if (!(el instanceof HTMLElement)) return;
  const isField = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && /^(text|search|)$/.test(el.type)) || el.isContentEditable;
  if (!isField) return;
  if (!el.hasAttribute("autocapitalize")) el.setAttribute("autocapitalize", "off");
  if (!el.hasAttribute("autocorrect")) el.setAttribute("autocorrect", "off");
}

export function installPlainTextFields() {
  if (typeof document === "undefined") return;
  // pointerdown comes before the field gets focus, so the settings are in place when typing starts
  document.addEventListener("pointerdown", (e) => markPlainTextField(e.target as Element), true);
  document.addEventListener("focusin", (e) => markPlainTextField(e.target as Element), true);
}
