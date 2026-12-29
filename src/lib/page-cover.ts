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
  // Escape would close it. The page hears the key even when focus has left the cover, and a cover that closes anyway comes back.
  let covering = true;
  const noEscape = (event: KeyboardEvent) => { if (event.key === "Escape") event.preventDefault(); };
  document.addEventListener("keydown", noEscape, true);
  cover.addEventListener("cancel", (event) => event.preventDefault());
  cover.addEventListener("close", () => { if (covering) cover.showModal(); });
  document.body.append(cover);
  cover.showModal();
  return () => {
    covering = false;
    document.removeEventListener("keydown", noEscape, true);
    cover.close();
    cover.remove();
  };
}
