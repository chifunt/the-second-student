import type { SceneConfig } from "../../scenes/sceneTypes";
import { getElementTop } from "../scrollLock";
import { NAVIGATION_SETTLED_EVENT } from "./events";
import type { NavigationSettledDetail } from "./events";

export type SceneStop = {
  element: HTMLElement;
  id: string;
  index: number;
};

const ALIGNMENT_TOLERANCE_PX = 2;

export function getTrackingElement(element: HTMLElement): HTMLElement {
  const parent = element.parentElement;

  return parent?.classList.contains("pin-spacer") ? parent : element;
}

export function isPinnedScene(element: HTMLElement): boolean {
  return getTrackingElement(element) !== element;
}

// A scene taller than the viewport is "settled" anywhere inside it: the reader
// is reading, not between scenes, so nothing should pull the page elsewhere.
export function isReadingInsideTallScene(element: HTMLElement): boolean {
  const rect = getTrackingElement(element).getBoundingClientRect();

  return (
    rect.height > window.innerHeight + ALIGNMENT_TOLERANCE_PX &&
    rect.top <= ALIGNMENT_TOLERANCE_PX &&
    rect.bottom >= window.innerHeight - ALIGNMENT_TOLERANCE_PX
  );
}

// Resting scroll positions for a stop: its top, plus its bottom edge when the
// scene is taller than the viewport, so a reader leaving a tall scene settles
// at its end instead of being thrown back to its start.
export function getStopRestingPositions(stop: SceneStop): number[] {
  const top = getElementTop(stop.element);
  const height = getTrackingElement(stop.element).getBoundingClientRect().height;
  const overflow = height - window.innerHeight;

  if (isPinnedScene(stop.element) || overflow <= ALIGNMENT_TOLERANCE_PX) {
    return [top];
  }

  return [top, top + overflow];
}

export function getSceneStops(scenes: readonly SceneConfig[]): SceneStop[] {
  return scenes
    .map((scene, index) => {
      const element = document.getElementById(scene.id);

      return element ? { element, id: scene.id, index } : null;
    })
    .filter((stop): stop is SceneStop => Boolean(stop));
}

export function findClosestSceneIndex(stops: readonly SceneStop[]): number {
  const viewportCenter = window.innerHeight / 2;
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;

  stops.forEach((stop) => {
    const rect = getTrackingElement(stop.element).getBoundingClientRect();
    const distance = Math.abs(rect.top + rect.height / 2 - viewportCenter);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = stop.index;
    }
  });

  return bestIndex;
}

export function updateSceneHash(id: string): void {
  const nextUrl = `${window.location.pathname}${window.location.search}#${id}`;

  if (window.location.hash !== `#${id}`) {
    window.history.replaceState(null, "", nextUrl);
  }
}

export function dispatchNavigationSettled(stop: SceneStop, splitStep?: number): void {
  window.dispatchEvent(
    new CustomEvent<NavigationSettledDetail>(NAVIGATION_SETTLED_EVENT, {
      detail: {
        id: stop.id,
        index: stop.index,
        splitStep,
      },
    }),
  );
}

export function scrollImmediatelyToStop(stop: SceneStop): void {
  window.scrollTo(0, getElementTop(stop.element));
  updateSceneHash(stop.id);
  dispatchNavigationSettled(stop);
}
