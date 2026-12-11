// The real API server (server/index.js), started for browser tests with
// Supabase sign-in stubbed out, so /api/execute and /api/run can be called
// without an account. Never use this outside tests.
const path = require('path');
const Module = require('module');

const load = Module._load;
Module._load = function stubSupabase(request, ...rest) {
  if (request === '@supabase/supabase-js') {
    return { createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'test-user' } }, error: null }) } }) };
  }
  return load.call(this, request, ...rest);
};

process.env.PORT = process.env.PORT || '5099';
process.env.SUPABASE_URL = 'http://stub';
process.env.SUPABASE_ANON_KEY = 'stub';
const serverDir = path.resolve(__dirname, '../../../server');
process.chdir(serverDir);
require(path.join(serverDir, 'index.js'));
