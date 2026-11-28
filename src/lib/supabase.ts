import { createClient } from '@supabase/supabase-js';

// Use environment variables with fallbacks to hardcoded values
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || "https://nujhoozgkgidpitqvqzm.supabase.co";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_bm8VZlwMFIFxG7kWGZABDQ_CcIFNDzT";

// Log which configuration is being used
console.log('Using Supabase URL:', supabaseUrl);

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
