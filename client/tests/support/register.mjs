// Lets Node import the app's source the way Vite does: `import x from './minish'`
// (no .js) works. Loaded with `node --import ./tests/support/register.mjs`.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.') && !/\.\w+$/.test(specifier)) return next(`${specifier}.js`, context);
      throw err;
    }
  },
});
