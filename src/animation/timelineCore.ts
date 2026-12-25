import gsap from "gsap";
import { animateCharts } from "./chartAnimations";
import { isStackedLayout } from "./stackedLayout";

// ScrollTrigger may initialize timelines before a scene is reached; disabling
// immediate render keeps static/reduced-motion content from being hidden early.
gsap.defaults({ immediateRender: false });

export type TimelineOptions = {
  pin?: boolean;
  scrub?: number | boolean;
  start?: string;
  end?: string;
  onEnterBack?: () => void;
  onLeave?: () => void;
  onUpdate?: (self: { progress: number }) => void;
};

const DATA_FOCUS_HOLD_SECONDS = 3;
const DATA_FOCUS_RELEASE_SECONDS = 0.65;
const DATA_FOCUS_CONTENT_DELAY = 0.16;

export const DATA_FOCUS_CONTENT_START =
  DATA_FOCUS_HOLD_SECONDS + DATA_FOCUS_RELEASE_SECONDS + DATA_FOCUS_CONTENT_DELAY;

export function sceneTimeline(
  container: HTMLElement,
  options: TimelineOptions = {},
): gsap.core.Timeline {
  const shouldRunImmediately =
    !options.scrub &&
    Boolean(container.dataset.dataFocus) &&
    container.dataset.entryAnimationReady === "true" &&
    container.classList.contains("entry-overlay-dismissed");

  const timeline = gsap.timeline({
    defaults: {
      duration: 0.7,
      ease: "power2.out",
    },
    paused: shouldRunImmediately,
    scrollTrigger: shouldRunImmediately
      ? undefined
      : {
          trigger: container,
          start: options.start ?? "top 70%",
          end: options.end ?? "bottom 30%",
          once: !options.scrub,
          onEnterBack: options.onEnterBack,
          onLeave: options.onLeave,
          onUpdate: options.onUpdate,
          pin: options.pin,
          scrub: options.scrub,
        },
  });

  if (!options.scrub) {
    timeline.eventCallback("onComplete", () => {
      container.classList.add("scene-animation-complete");
    });
  }

  return timeline;
}

// The data-focus wash spotlights a chart beside the story. Stacked, that
// chart usually sits a screen or more below the fold, so the wash would only
// dim what the reader can see; stacked layouts skip the hold entirely.
function holdsDataFocus(container: HTMLElement): boolean {
  return Boolean(container.dataset.dataFocus) && !isStackedLayout();
}

export function sceneContentPosition(container: HTMLElement, offset = 0): number {
  return (holdsDataFocus(container) ? DATA_FOCUS_CONTENT_START : 0) + offset;
}

function releaseDataFocus(container: HTMLElement): void {
  container.classList.remove("data-focus-active", "data-focus-prearmed");
  container.classList.add("data-focus-released");
}

export function playDataFocus(
  timeline: gsap.core.Timeline,
  container: HTMLElement,
  position = 0,
): void {
  const target = container.querySelector<HTMLElement>("[data-focus-target]");
  const wash = container.querySelector<HTMLElement>(".data-focus-wash");

  if (!target || !wash) {
    return;
  }

  if (!holdsDataFocus(container)) {
    timeline.add(() => releaseDataFocus(container), position);
    return;
  }

  const isPrearmed = container.classList.contains("data-focus-prearmed");

  timeline.add(() => container.classList.add("data-focus-active"), position);

  if (!isPrearmed) {
    timeline.set(wash, { autoAlpha: 1 }, position).fromTo(
      target,
      {
        scale: container.dataset.dataFocus === "soft" ? 1.012 : 1.025,
        y: container.dataset.dataFocus === "soft" ? -2 : -5,
      },
      {
        duration: 0.8,
        scale: 1,
        y: 0,
      },
      position + 0.08,
    );
  } else {
    timeline.to(
      target,
      {
        duration: 0.8,
        scale: 1,
        y: 0,
      },
      position + 0.08,
    );
  }

  timeline.to(
    wash,
    {
      autoAlpha: 0,
      duration: DATA_FOCUS_RELEASE_SECONDS,
      onComplete: () => releaseDataFocus(container),
    },
    position + DATA_FOCUS_HOLD_SECONDS,
  );
}

export function baseReveal(container: HTMLElement): gsap.core.Timeline {
  const hasDataFocus = Boolean(container.dataset.dataFocus);
  const timeline = sceneTimeline(container, {
    start: hasDataFocus ? "top 5%" : undefined,
  });
  const sceneInner = container.querySelector(".scene-inner");

  if (!hasDataFocus) {
    timeline.from(sceneInner, {
      autoAlpha: 0,
      duration: 0.8,
      scale: 0.985,
      y: 26,
    });
  }

  playDataFocus(timeline, container, 0.02);
  animateCharts(timeline, container, hasDataFocus ? 0.18 : 0.25);

  return timeline;
}

export function revealMessages(
  timeline: gsap.core.Timeline,
  container: HTMLElement,
  selector = ".msg, .phone-bubble",
  position = 0.3,
): void {
  const messages = container.querySelectorAll(selector);

  if (messages.length > 0) {
    timeline.from(
      messages,
      {
        autoAlpha: 0,
        duration: 0.45,
        stagger: 0.14,
        y: 18,
      },
      sceneContentPosition(container, position),
    );
  }
}
