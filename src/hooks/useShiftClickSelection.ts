import { useRef, useEffect } from 'react';

/**
 * Custom hook for handling shift-click selection in lists
 * 
 * Enables shift-click behavior: hold Shift and click a checkbox to select/deselect
 * all items between the last clicked checkbox and the current one.
 * 
 * @param items - Array of items in the list (used to determine order)
 * @param getItemId - Function to extract the ID from an item
 * @param selectedIds - Set of currently selected IDs
 * @param onSelectionChange - Callback when selection changes
 * @returns Handler function for checkbox clicks
 * 
 * @example
 * ```tsx
 * const handleCheckboxClick = useShiftClickSelection(
 *   filteredItems,
 *   (item) => item.id,
 *   selectedIds,
 *   setSelectedIds
 * );
 * 
 * <input
 *   type="checkbox"
 *   checked={selectedIds.has(item.id)}
 *   onChange={(e) => handleCheckboxClick(item.id, e, e.target.checked)}
 * />
 * ```
 */
export function useShiftClickSelection<T, TId extends number | string>(
  items: T[],
  getItemId: (item: T) => TId,
  selectedIds: Set<TId>,
  onSelectionChange: (newSelectedIds: Set<TId>) => void,
  selectionScope?: string
) {
  const anchor = useRef<TId | null>(null);

  useEffect(() => { anchor.current = null; }, [selectionScope]);
  useEffect(() => {
    if (selectedIds.size === 0) anchor.current = null;
  }, [selectedIds.size]);

  return (itemId: TId, event: React.MouseEvent | React.ChangeEvent, checked: boolean) => {
    let range = [itemId];
    if ('shiftKey' in event && event.shiftKey && anchor.current !== null) {
      const ids = items.map(getItemId);
      const start = ids.indexOf(anchor.current);
      const end = ids.indexOf(itemId);
      if (start >= 0 && end >= 0) {
        range = ids.slice(Math.min(start, end), Math.max(start, end) + 1);
      }
    }

    const next = new Set(selectedIds);
    for (const id of range) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    anchor.current = itemId;
    onSelectionChange(next);
  };
}
