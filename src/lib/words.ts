/** Plain lowercase words, so “Café” is found by “cafe” and “Mom’s” by “moms”. */
export const wordsOf = (text: string) =>
  text.normalize("NFD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
