export const MODERATION_PAGE_SIZE = 20;

/**
 * Slice a list into one page. The page number is clamped to the available
 * pages so a filter that shrinks the list lands on a page that exists.
 */
export function paginate<T>(
  items: T[],
  page: number,
  pageSize: number = MODERATION_PAGE_SIZE,
): { items: T[]; page: number; pageCount: number } {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const clampedPage = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const start = (clampedPage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    page: clampedPage,
    pageCount,
  };
}
