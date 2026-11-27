// main HorizontalArrowScroller.swift: .8 page ratio, 40px minimum and .5px edge tolerance.
export function markerFilterScrollState({ clientWidth, scrollWidth, scrollLeft }) {
  const maximum = Math.max(0, scrollWidth - clientWidth);
  const left = Math.max(0, Math.min(maximum, scrollLeft));
  return { left, maximum, canScrollLeft: left > .5, canScrollRight: left < maximum - .5 };
}

export function markerFilterPagePosition(metrics, direction) {
  const { left, maximum } = markerFilterScrollState(metrics);
  const step = Math.max(40, metrics.clientWidth * .8);
  return Math.max(0, Math.min(maximum, left + (direction === 'left' ? -step : step)));
}
