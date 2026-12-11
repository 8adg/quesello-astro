import { createClient } from '@supabase/supabase-js';

const stamparSupabaseUrl = String(import.meta.env.PUBLIC_STAMPAR_SUPABASE_URL || '').trim();
const stamparSupabaseKey = String(import.meta.env.PUBLIC_STAMPAR_SUPABASE_PUBLISHABLE_KEY || '').trim();

const missingStamparVars = [];
if (!stamparSupabaseUrl) missingStamparVars.push('PUBLIC_STAMPAR_SUPABASE_URL');
if (!stamparSupabaseKey) missingStamparVars.push('PUBLIC_STAMPAR_SUPABASE_PUBLISHABLE_KEY');

if (missingStamparVars.length > 0) {
  const message = `[stamparSupabase] Faltan variables de entorno requeridas: ${missingStamparVars.join(', ')}`;
  console.error(message);
  throw new Error(message);
}

export const hasStamparCredentials = true;

const GLOBAL_STAMPAR_KEY = '__stamparSupabaseClient';

function getStamparSupabaseClient() {
  if (!globalThis[GLOBAL_STAMPAR_KEY]) {
    globalThis[GLOBAL_STAMPAR_KEY] = createClient(
      stamparSupabaseUrl,
      stamparSupabaseKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          storageKey: 'sb-stampar-public-noop',
        },
        global: {
          fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }),
        },
      }
    );
  }
  return globalThis[GLOBAL_STAMPAR_KEY];
}

export const stamparSupabase = getStamparSupabaseClient();

export const STAMPAR_PUBLIC_BASE_URL = 'https://stamp.ar';
