const { sendJson } = require('../lib/cbu');

/**
 * Return public Supabase configuration from environment variables.
 */
function handleConfig(req, res, options = {}) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const env = options.env || process.env;
  sendJson(res, 200, {
    supabaseUrl: String(env.SUPABASE_URL || '').trim(),
    supabaseAnonKey: String(env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '').trim(),
    calculationsTable: String(env.SUPABASE_CALCULATIONS_TABLE || 'calculations').trim(),
    profilesTable: String(env.SUPABASE_PROFILES_TABLE || 'profiles').trim()
  });
}

module.exports = handleConfig;
module.exports.handleConfig = handleConfig;
