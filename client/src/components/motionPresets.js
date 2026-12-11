// Shared motion values, so every moving part of the shell keeps the same hand.
// Transform and opacity only; <MotionConfig reducedMotion="user"> (App.jsx)
// drops the movement for people who ask for less of it.
export const EASE = [0.2, 0, 0, 1]; // the `ease-axis` curve

// an active indicator sliding to its new place (layoutId)
export const SLIDE = { type: 'tween', duration: 0.22, ease: EASE };

// a small surface arriving (palette, listbox, chip) and leaving a touch faster
export const POP = { duration: 0.16, ease: EASE };
export const POP_EXIT = { duration: 0.1, ease: 'easeIn' };

// a section arriving on a page: it rises and comes into focus. `custom` is its
// place in the order. The filter is dropped once settled.
export const RISE = {
  hidden: { opacity: 0, y: 20, filter: 'blur(5px)' },
  show: (i = 0) => ({
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: { duration: 0.7, ease: EASE, delay: 0.08 + i * 0.09 },
    transitionEnd: { filter: 'none' },
  }),
};
export const rise = (i = 0) => ({ variants: RISE, initial: 'hidden', animate: 'show', custom: i });

// a display heading sliding up from behind its own baseline (parent clips it)
export const UNMASK = {
  initial: { y: '108%' },
  animate: { y: 0 },
  transition: { duration: 0.85, ease: EASE },
};

// a sheet opening under its trigger and closing again
export const UNFOLD = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1, transition: { height: { duration: 0.34, ease: EASE }, opacity: { duration: 0.28, delay: 0.06 } } },
  exit: { height: 0, opacity: 0, transition: { height: { duration: 0.24, ease: EASE }, opacity: { duration: 0.14 } } },
};
