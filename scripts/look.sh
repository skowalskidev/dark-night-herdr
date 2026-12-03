# The files that make up the Dark Night look, shared by install.sh and capture.sh (sourced, not run).
# Paths are the same in this repo and in Herdr's folder.
LOOK_FILES="themes/dark-night.json layouts/simon.json mods/simon-spaces/cloud.svg mods/simon-spaces/orchestrator.svg mods/simon-spaces/reviewer.svg"
# <Herdr's shipped mod>:<this look's clone>. Each clone is mods/<clone>.patch over the shipped main.js,
# plus mods/roles.js copied into it (a mod cannot import from another mod's folder).
LOOK_HELPERS="roles.js sidebar.js styles.js"
LOOK_MODS="spaces:simon-spaces agents:simon-agents"
# settings.json keys this look sets. Notifications and sounds remain Herdr defaults.
LOOK_SETTINGS="extras/settings.json"
