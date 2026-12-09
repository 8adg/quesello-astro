import { createClient } from '@supabase/supabase-js';

const stamparSupabaseUrl = String(import.meta.env.PUBLIC_STAMPAR_SUPABASE_URL || '').trim();
const stamparSupabaseKey = String(import.meta.env.PUBLIC_STAMPAR_SUPABASE_PUBLISHABLE_KEY || '').trim();

export const hasStamparCredentials = Boolean(stamparSupabaseUrl && stamparSupabaseKey);

export const stamparSupabase = createClient(
  stamparSupabaseUrl || 'https://placeholder.supabase.co',
  stamparSupabaseKey || 'placeholder-key',
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }),
    },
  }
);

export const STAMPAR_PUBLIC_BASE_URL = 'https://stamp.ar';
