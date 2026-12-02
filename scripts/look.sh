# The files that make up the Dark Night look, shared by install.sh and capture.sh (sourced, not run).
# Paths are the same in this repo and in Herdr's folder.
LOOK_FILES="themes/dark-night.json layouts/simon.json mods/simon-spaces/cloud.svg mods/simon-spaces/orchestrator.svg mods/simon-spaces/reviewer.svg sounds/silent.mp3 sounds/herdr-done.mp3 sounds/herdr-blocked.mp3"
# <Herdr's shipped mod>:<this look's clone>. Each clone is mods/<clone>.patch over the shipped main.js,
# plus mods/roles.js copied into it (a mod cannot import from another mod's folder).
LOOK_MODS="spaces:simon-spaces agents:simon-agents toast:simon-toast"
# settings.json keys this look sets: the font, and Herdr's own alert sounds silenced so only role agents
# sound (the agents mod plays Herdr's default sounds for them).
LOOK_SETTINGS="extras/settings.json"
