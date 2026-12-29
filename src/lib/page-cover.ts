/**
 * Covers the page while another budget opens, so nothing can be typed or saved in the one being left.
 * A native modal does it: everything behind it, open windows included, stops taking clicks, keys and focus.
 * Answers with how to uncover it, for when the budget didn't open.
 */
export function coverPage(message: string): () => void {
  const cover = document.createElement("dialog");
  cover.className = "new-look nl-page-cover";
  cover.setAttribute("aria-label", message);
  const note = document.createElement("p");
  note.setAttribute("role", "status");
  note.textContent = message;
  cover.append(note);
  // Escape would close it.
  cover.addEventListener("cancel", (event) => event.preventDefault());
  cover.addEventListener("keydown", (event) => { if (event.key === "Escape") event.preventDefault(); });
  document.body.append(cover);
  cover.showModal();
  return () => { cover.close(); cover.remove(); };
}
