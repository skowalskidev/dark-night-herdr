// Profiles (one per company or client, plus your own): which one each local space's folder belongs to, so the
// Spaces sidebar can show a labelled section per profile. Pure, so it runs under node for the test; the mod
// passes Herdr's functions in.
// Where the rule lives: settings.json "profile_command", a shell command whose {folder} is the space's folder.
// It prints one line `name<TAB>label<TAB>class` and exits 0. No key, or a command that fails, means no
// sections: the sidebar stays exactly as without this file.

// The command template from settings.json's text, or null when absent, empty or not a string.
export function parseCommand(settingsText) {
  try {
    const command = JSON.parse(settingsText ?? "{}")?.profile_command;
    return typeof command === "string" && command.trim() ? command : null;
  } catch { return null; }
}

// Reads the template now. A missing or broken settings.json means no command.
export async function readCommand({ appHome, readTextFile }) {
  try { return parseCommand(await readTextFile(appHome() + "/settings.json")); } catch { return null; }
}

// sh arguments for the template run on one folder. The folder goes in as $1, never into the script text, so
// a folder name with quotes, spaces or `$` cannot change the command.
export function commandArgs(template, folder) {
  return ["-c", template.replaceAll("{folder}", '"$1"'), "profile", folder];
}

// The profile from the command's result: { name, label, kind }, or null when it failed or printed nothing usable.
export function parseProfile(result) {
  if (!result || result.code !== 0 || typeof result.stdout !== "string") return null;
  const [name, label, kind] = (result.stdout.split("\n")[0] ?? "").split("\t").map((s) => s.trim());
  if (!name) return null;
  return { name, label: label || name, kind: kind || null };
}

// Rows in sections, one per profile in the order each first appears, then one unlabelled section for rows
// whose folder has no profile. A worktree row (tree set) stays with the checkout row above it. Headers show
// only when more than one profile is present; otherwise one section holds every row in its order.
// profileOf(row): its profile, or null/undefined.
export function groupByProfile(rows, profileOf) {
  const sections = new Map();
  let above = null;
  for (const row of rows) {
    const profile = row.tree ? above : (profileOf(row) ?? null);
    if (!row.tree) above = profile;
    const key = profile?.name ?? null;
    if (!sections.has(key)) sections.set(key, { name: key, label: profile?.label ?? null, rows: [] });
    sections.get(key).rows.push(row);
  }
  const named = [...sections.values()].filter((s) => s.name !== null);
  if (named.length < 2) return { headers: false, sections: [{ name: null, label: null, rows: [...rows] }] };
  const rest = sections.get(null);
  return { headers: true, sections: rest ? [...named, rest] : named };
}
