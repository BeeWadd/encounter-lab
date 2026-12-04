import "server-only";
import { createClient } from "@supabase/supabase-js";

// Create the server-only database client using encironment configuration. 
// Server components and API handlers use this client to access Supabase.
export function createSupabaseClient() {
    const url = process.env.SUPABASE_URL;
    const secretKey = process.env.SUPABASE_SECRET_KEY;

    if (!url || !secretKey) {
        throw new Error("Missing Supabase environment variables.");
    }

    return createClient(url, secretKey, {
        
        // This server client uses the configured secret key, 
        // so it does not maintain or refresh a browser sign-in session.
        auth: {
            persistSession: false,
            autoRefreshToken: false,
        },
    });
}