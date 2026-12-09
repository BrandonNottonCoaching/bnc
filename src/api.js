import { supabase } from "./supabaseClient";

/* ============== Auth ============== */

export async function signUp({ email, password, name, role }) {
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  const userId = data.user?.id;
  if (!userId) throw new Error("Sign-up succeeded but no user id was returned — check Supabase email confirmation settings.");

  const { error: profileError } = await supabase
    .from("profiles")
    .insert({ id: userId, name, role });
  if (profileError) throw profileError;

  return { id: userId, name, role, email };
}

export async function signIn({ email, password }) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  const profile = await getProfile(data.user.id);
  return { ...profile, email: data.user.email };
}

export async function signOut() {
  await supabase.auth.signOut();
}

export async function getCurrentSession() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) return null;
  const profile = await getProfile(data.session.user.id);
  if (!profile) return null;
  return { ...profile, email: data.session.user.email };
}

/* ============== Profiles ============== */

export async function getProfile(id) {
  const { data, error } = await supabase.from("profiles").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}

export async function listClients() {
  const { data, error } = await supabase.from("profiles").select("*").eq("role", "client").order("name");
  if (error) throw error;
  return data || [];
}

/* ============== Client groups / folders (coach-only) ============== */

export async function listClientGroups() {
  const { data, error } = await supabase.from("client_groups").select("client_id, group_name");
  if (error) throw error;
  const map = {};
  (data || []).forEach((r) => { if (r.group_name) map[r.client_id] = r.group_name; });
  return map;
}

export async function setClientGroup(clientId, groupName) {
  if (!groupName) {
    const { error } = await supabase.from("client_groups").delete().eq("client_id", clientId);
    if (error) throw error;
    return;
  }
  const { error } = await supabase
    .from("client_groups")
    .upsert({ client_id: clientId, group_name: groupName }, { onConflict: "client_id" });
  if (error) throw error;
}

// Permanently deletes a client's account and all their data (trainer-only, enforced server-side).
export async function deleteClientAccount(clientId) {
  const { error } = await supabase.rpc("delete_client_account", { target: clientId });
  if (error) throw error;
}

/* ============== Exercise demo videos (Bunny Stream) ============== */

import { Upload } from "tus-js-client";

// Ask our secure function to create the Bunny video + signed upload credentials.
async function prepareBunnyUpload(title) {
  const { data, error } = await supabase.functions.invoke("bunny-upload-auth", {
    body: { title: title || "Exercise demo" },
  });
  if (error) throw error;
  if (!data || !data.videoId) throw new Error(data?.error || "Upload prep failed");
  return data;
}

// Shared library of reusable demo videos (coach-only).
export async function listExerciseVideos() {
  const { data, error } = await supabase.from("exercise_video_library").select("id, name, video_url").order("name");
  if (error) throw error;
  return data || [];
}
export async function addExerciseVideoToLibrary(name, videoUrl) {
  const { data, error } = await supabase
    .from("exercise_video_library")
    .insert({ name: name || "Exercise demo", video_url: videoUrl })
    .select("id, name, video_url")
    .maybeSingle();
  if (error) throw error;
  return data;
}
export async function deleteExerciseVideoFromLibrary(id) {
  const { error } = await supabase.from("exercise_video_library").delete().eq("id", id);
  if (error) throw error;
}

// Delete a library video everywhere: from Bunny storage and from the library table.
export async function removeExerciseVideo(item) {
  const guid = (item.video_url || "").split("/").pop();
  if (guid) {
    try { await supabase.functions.invoke("bunny-delete-video", { body: { videoId: guid } }); } catch (e) { console.error(e); }
  }
  const { error } = await supabase.from("exercise_video_library").delete().eq("id", item.id);
  if (error) throw error;
}

function logUpload(msg) {
  try { supabase.from("upload_debug").insert({ msg: String(msg).slice(0, 500) }).then(() => {}, () => {}); } catch (e) {}
}

// Upload the file straight to Bunny (direct, resumable), returns the embed URL to store.
export function uploadExerciseVideo(file, onProgress) {
  return new Promise((resolve, reject) => {
    logUpload("START name=" + (file.name || "?") + " type=" + (file.type || "?") + " size=" + (file.size || 0));
    prepareBunnyUpload(file.name)
      .then((auth) => {
        logUpload("AUTH ok videoId=" + auth.videoId);
        let lastPct = -1;
        const upload = new Upload(file, {
          endpoint: "https://video.bunnycdn.com/tusupload",
          retryDelays: [0, 3000, 5000, 10000, 20000],
          chunkSize: 5 * 1024 * 1024,
          headers: {
            AuthorizationSignature: auth.signature,
            AuthorizationExpire: String(auth.expiration),
            VideoId: auth.videoId,
            LibraryId: String(auth.libraryId),
          },
          metadata: {
            filetype: file.type || "video/mp4",
            title: file.name || "Exercise demo",
          },
          onShouldRetry: (err, attempt) => {
            let status = "";
            try { status = err && err.originalResponse ? err.originalResponse.getStatus() : ""; } catch (e) {}
            logUpload("RETRY attempt=" + attempt + " status=" + status + " msg=" + (err && err.message ? err.message : String(err)));
            return attempt < 5;
          },
          onError: (err) => {
            let status = "";
            let body = "";
            try { status = err && err.originalResponse ? err.originalResponse.getStatus() : ""; } catch (e) {}
            try { body = err && err.originalResponse ? String(err.originalResponse.getBody()).slice(0, 300) : ""; } catch (e) {}
            const detail = "ERROR status=" + status + " | msg=" + (err && err.message ? err.message : String(err)) + " | body=" + body;
            logUpload(detail);
            reject(new Error("Bunny upload failed" + (status ? " (HTTP " + status + ")" : "") + ": " + (err && err.message ? err.message : String(err))));
          },
          onProgress: (sent, total) => {
            if (total) {
              const pct = Math.round((sent / total) * 100);
              if (onProgress) onProgress(pct);
              if (pct !== lastPct && (pct % 20 === 0 || pct >= 95)) { lastPct = pct; logUpload("PROGRESS " + pct + "% (" + sent + "/" + total + ")"); }
            }
          },
          onSuccess: () => { logUpload("SUCCESS videoId=" + auth.videoId); resolve({ url: auth.embedUrl }); },
        });
        upload.start();
      })
      .catch((e) => { logUpload("PREPARE_FAIL " + (e && e.message ? e.message : String(e))); reject(e); });
  });
}

/* ============== Program ============== */

export async function getProgram(clientId) {
  const { data, error } = await supabase.from("programs").select("*").eq("client_id", clientId).maybeSingle();
  if (error) throw error;
  return data ? data.sessions : null;
}

export async function saveProgram(clientId, sessions) {
  const { error } = await supabase
    .from("programs")
    .upsert({ client_id: clientId, sessions, updated_at: new Date().toISOString() });
  if (error) throw error;
}

/* ============== Workouts ============== */

export async function listWorkouts(clientId) {
  const { data, error } = await supabase
    .from("workouts")
    .select("*")
    .eq("client_id", clientId)
    .order("date", { ascending: false });
  if (error) throw error;
  return (data || []).map((w) => ({
    date: w.date,
    sessionName: w.session_name,
    rows: w.rows,
    notes: w.notes,
    loggedWith: w.logged_with,
  }));
}

export async function saveWorkout(clientId, entry) {
  const { error } = await supabase.from("workouts").upsert(
    {
      client_id: clientId,
      date: entry.date,
      session_name: entry.sessionName,
      rows: entry.rows,
      notes: entry.notes,
      logged_with: entry.loggedWith,
    },
    { onConflict: "client_id,date" }
  );
  if (error) throw error;
}

/* ============== Nutrition ============== */

export async function getNutritionGoal(clientId) {
  const { data, error } = await supabase.from("nutrition_goals").select("*").eq("client_id", clientId).maybeSingle();
  if (error) throw error;
  if (!data) return { cal: 2200, protein: 160, carb: 220, fat: 70 };
  return { cal: data.cal, protein: data.protein, carb: data.carb, fat: data.fat };
}

export async function saveNutritionGoal(clientId, goal) {
  const { error } = await supabase.from("nutrition_goals").upsert({ client_id: clientId, ...goal });
  if (error) throw error;
}

export async function getNutritionDay(clientId, date) {
  const { data, error } = await supabase
    .from("nutrition_days")
    .select("*")
    .eq("client_id", clientId)
    .eq("date", date)
    .maybeSingle();
  if (error) throw error;
  return data ? data.meals : [];
}

export async function saveNutritionDay(clientId, date, meals) {
  const { error } = await supabase
    .from("nutrition_days")
    .upsert({ client_id: clientId, date, meals }, { onConflict: "client_id,date" });
  if (error) throw error;
}

// All nutrition days from a date onward — used for the weekly adherence score.
export async function listNutritionDays(clientId, fromDate) {
  const { data, error } = await supabase
    .from("nutrition_days")
    .select("date, meals")
    .eq("client_id", clientId)
    .gte("date", fromDate);
  if (error) throw error;
  return data || [];
}

export async function listSavedFoods(clientId) {
  const { data, error } = await supabase
    .from("saved_foods")
    .select("*")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(40);
  if (error) throw error;
  return data || [];
}

export async function addSavedFood(clientId, food) {
  const { error } = await supabase.from("saved_foods").insert({ client_id: clientId, ...food });
  if (error) throw error;
}

/* ============== Activity ============== */

export async function getActivityGoal(clientId) {
  const { data, error } = await supabase.from("activity_goals").select("*").eq("client_id", clientId).maybeSingle();
  if (error) throw error;
  return data ? data.step_goal : 8000;
}

export async function saveActivityGoal(clientId, stepGoal) {
  const { error } = await supabase.from("activity_goals").upsert({ client_id: clientId, step_goal: stepGoal });
  if (error) throw error;
}

export async function getActivityDay(clientId, date) {
  const { data, error } = await supabase
    .from("activity_days")
    .select("*")
    .eq("client_id", clientId)
    .eq("date", date)
    .maybeSingle();
  if (error) throw error;
  return data ? { steps: data.steps, cardio: data.cardio } : { steps: 0, cardio: [] };
}

export async function listActivityDays(clientId, fromDate) {
  const { data, error } = await supabase
    .from("activity_days")
    .select("*")
    .eq("client_id", clientId)
    .gte("date", fromDate);
  if (error) throw error;
  return data || [];
}

export async function saveActivityDay(clientId, date, { steps, cardio }) {
  const { error } = await supabase
    .from("activity_days")
    .upsert({ client_id: clientId, date, steps, cardio }, { onConflict: "client_id,date" });
  if (error) throw error;
}

/* ============== Body weight ============== */

export async function listBodyweight(clientId) {
  const { data, error } = await supabase
    .from("bodyweight_entries")
    .select("*")
    .eq("client_id", clientId)
    .order("date", { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function addBodyweight(clientId, date, weight) {
  const { error } = await supabase.from("bodyweight_entries").insert({ client_id: clientId, date, weight });
  if (error) throw error;
}

export async function deleteBodyweight(id) {
  const { error } = await supabase.from("bodyweight_entries").delete().eq("id", id);
  if (error) throw error;
}

/* ============== Photos ============== */

export async function listPhotos(clientId) {
  const { data, error } = await supabase
    .from("photos")
    .select("*")
    .eq("client_id", clientId)
    .order("date", { ascending: false });
  if (error) throw error;
  const withUrls = await Promise.all(
    (data || []).map(async (p) => {
      const { data: signed } = await supabase.storage
        .from("progress-photos")
        .createSignedUrl(p.storage_path, 60 * 60);
      return { id: p.id, date: p.date, image: signed?.signedUrl, path: p.storage_path };
    })
  );
  return withUrls;
}

export async function uploadPhoto(clientId, blob) {
  const path = `${clientId}/${Date.now()}.jpg`;
  const { error: uploadError } = await supabase.storage.from("progress-photos").upload(path, blob, {
    contentType: "image/jpeg",
  });
  if (uploadError) throw uploadError;

  const { error: insertError } = await supabase
    .from("photos")
    .insert({ client_id: clientId, date: new Date().toISOString().slice(0, 10), storage_path: path });
  if (insertError) throw insertError;
}

export async function deletePhoto(id, path) {
  await supabase.storage.from("progress-photos").remove([path]);
  const { error } = await supabase.from("photos").delete().eq("id", id);
  if (error) throw error;
}

/* ============== Check-ins ============== */

export async function listCheckIns(clientId) {
  const { data, error } = await supabase
    .from("check_ins")
    .select("*")
    .eq("client_id", clientId)
    .order("date", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function addCheckIn(clientId, entry) {
  const { error } = await supabase.from("check_ins").insert({ client_id: clientId, ...entry });
  if (error) throw error;
}

export async function deleteCheckIn(id) {
  const { error } = await supabase.from("check_ins").delete().eq("id", id);
  if (error) throw error;
}

/* ============== Coach check-in review tracking ============== */

export async function latestCheckInPerClient() {
  const { data, error } = await supabase
    .from("check_ins")
    .select("client_id, date")
    .order("date", { ascending: false });
  if (error) throw error;
  const map = {};
  (data || []).forEach((row) => {
    if (!map[row.client_id]) map[row.client_id] = row.date;
  });
  return map;
}

export async function getCoachViews(coachId) {
  const { data, error } = await supabase
    .from("coach_views")
    .select("client_id, last_viewed")
    .eq("coach_id", coachId);
  if (error) throw error;
  const map = {};
  (data || []).forEach((row) => { map[row.client_id] = row.last_viewed; });
  return map;
}

export async function markClientViewed(coachId, clientId) {
  const { error } = await supabase
    .from("coach_views")
    .upsert({ coach_id: coachId, client_id: clientId, last_viewed: new Date().toISOString() }, { onConflict: "coach_id,client_id" });
  if (error) throw error;
}

/* ============== Plan phases ============== */

export async function listPhases(clientId) {
  const { data, error } = await supabase
    .from("plan_phases")
    .select("*")
    .eq("client_id", clientId)
    .order("start_date", { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function addPhase(clientId, phase) {
  const { error } = await supabase.from("plan_phases").insert({ client_id: clientId, ...phase });
  if (error) throw error;
}

export async function updatePhase(id, phase) {
  const { error } = await supabase.from("plan_phases").update(phase).eq("id", id);
  if (error) throw error;
}

export async function deletePhase(id) {
  const { error } = await supabase.from("plan_phases").delete().eq("id", id);
  if (error) throw error;
}

/* ============== Adherence target (coach-set weekly sessions) ============== */

export async function getAdherenceTarget(clientId) {
  const { data, error } = await supabase
    .from("adherence_targets")
    .select("weekly_sessions, track_steps, track_food")
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) throw error;
  return {
    weeklySessions: data ? data.weekly_sessions : 3,
    trackSteps: data ? data.track_steps : true,
    trackFood: data ? data.track_food : true,
  };
}

export async function saveAdherenceTarget(clientId, { weeklySessions, trackSteps, trackFood }) {
  const { error } = await supabase
    .from("adherence_targets")
    .upsert(
      { client_id: clientId, weekly_sessions: weeklySessions, track_steps: trackSteps, track_food: trackFood },
      { onConflict: "client_id" }
    );
  if (error) throw error;
}

/* ============== Shop / recommendations (coach-managed, all clients see) ============== */

export async function listShopItems() {
  const { data, error } = await supabase
    .from("shop_items")
    .select("*")
    .order("category", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data || []).map((it) => ({
    ...it,
    image: it.image_path ? supabase.storage.from("shop-photos").getPublicUrl(it.image_path).data.publicUrl : null,
  }));
}

export async function uploadShopImage(blob) {
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage.from("shop-photos").upload(path, blob, { contentType: "image/jpeg" });
  if (error) throw error;
  const url = supabase.storage.from("shop-photos").getPublicUrl(path).data.publicUrl;
  return { path, url };
}

export async function saveShopItem(item) {
  const payload = {
    category: item.category,
    name: item.name,
    note: item.note,
    code: item.code,
    url: item.url,
    price: item.price || null,
    sale_price: item.sale_price || null,
    image_path: item.image_path || null,
  };
  if (item.id) payload.id = item.id; // present -> update, absent -> insert with a new id
  const { error } = await supabase.from("shop_items").upsert(payload);
  if (error) throw error;
}

export async function deleteShopItem(id, imagePath) {
  if (imagePath) {
    try { await supabase.storage.from("shop-photos").remove([imagePath]); } catch (e) {}
  }
  const { error } = await supabase.from("shop_items").delete().eq("id", id);
  if (error) throw error;
}
