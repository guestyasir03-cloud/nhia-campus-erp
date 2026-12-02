import { createClient } from '@supabase/supabase-js';
import { offlineSupabaseFetch } from './offlineEngine';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);
export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      global: { fetch: offlineSupabaseFetch }
    })
  : null;
