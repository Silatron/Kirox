import { supabase } from "./supabase";

export async function getCurrentUserOrThrow() {
  const { data, error } = await supabase.auth.getUser();

  if (error) throw error;
  if (!data?.user) throw new Error("No signed-in user.");

  return data.user;
}

export async function loadCloudProfile() {
  const user = await getCurrentUserOrThrow();

  const { data, error } = await supabase
    .from("profiles")
    .select("profile_json")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) throw error;

  return data?.profile_json ?? null;
}

export async function saveCloudProfile(profile) {
  const user = await getCurrentUserOrThrow();

  const payload = {
    user_id: user.id,
    email: user.email ?? null,
    profile_json: profile ?? {},
  };

  const { error } = await supabase
    .from("profiles")
    .upsert(payload, { onConflict: "user_id" });

  if (error) throw error;

  return payload.profile_json;
}