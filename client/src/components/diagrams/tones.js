// State colours shared by every diagram. Fixed hues at low opacity read in
// both light and dark themes; text stays on the theme's ink.
export const TONE = {
  base: 'border-divider-strong bg-surface transition-colors duration-300',
  active: 'border-primary/60 bg-primary/15 transition-colors duration-300',
  compare: 'border-red-500/60 bg-red-500/15 transition-colors duration-300',
  done: 'border-green-500/60 bg-green-500/15 transition-colors duration-300',
  focus: 'border-amber-500/70 bg-amber-500/20 transition-colors duration-300',
  visited: 'border-sky-500/60 bg-sky-500/15 transition-colors duration-300',
  muted: 'border-divider bg-surface opacity-40 transition-colors duration-300',
};

export const DOT = {
  active: 'bg-primary transition-colors duration-300',
  compare: 'bg-red-500 transition-colors duration-300',
  done: 'bg-green-500 transition-colors duration-300',
  focus: 'bg-amber-500 transition-colors duration-300',
  visited: 'bg-sky-500 transition-colors duration-300',
  route: 'bg-violet-500 transition-colors duration-300',
};
