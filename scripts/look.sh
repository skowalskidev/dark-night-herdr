# The files that make up the Dark Night look, shared by install.sh and capture.sh (sourced, not run).
# Paths are the same in this repo and in Herdr's folder.
LOOK_FILES="themes/dark-night.json layouts/dark-night.json mods/dark-night-agents/main.js mods/dark-night-agents/mod.json mods/dark-night-spaces/main.js mods/dark-night-spaces/mod.json mods/dark-night-spaces/cloud.svg mods/dark-night-spaces/orchestrator.svg mods/dark-night-spaces/reviewer.svg"
# <Herdr's shipped mod>:<this look's clone>. Each clone is mods/<clone>.patch over the shipped main.js,
# plus the LOOK_HELPERS modules copied into it (a mod cannot import from another mod's folder).
LOOK_HELPERS="roles.js sidebar.js styles.js background.js profiles.js profile-ui.js settle.js remote.js"
LOOK_MODS="spaces:dark-night-spaces agents:dark-night-agents"
# settings.json keys this look sets. Notifications and sounds remain Herdr defaults.
LOOK_SETTINGS="extras/settings.json"
