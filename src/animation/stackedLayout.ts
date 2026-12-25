// Matches the `max-width: 900px` stacked layout in `styles/base/responsive.scss`.
export const STACKED_LAYOUT_QUERY = "(max-width: 900px)";
export const SIDE_BY_SIDE_LAYOUT_QUERY = "(min-width: 901px)";

export function isStackedLayout(): boolean {
  return window.matchMedia(STACKED_LAYOUT_QUERY).matches;
}
