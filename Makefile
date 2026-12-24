UUID := daycat@local
BUNDLE := build/$(UUID).shell-extension.zip

.PHONY: pack test install

pack:
	mkdir -p build
	glib-compile-schemas --strict --dry-run extension/schemas
	python3 scripts/pack.py

test: pack
	bash -n restart.sh
	bash -n symulate.sh
	gjs -m tests/modules.js extension/*.js scripts/*.js
	mkdir -p build/test/schemas
	glib-compile-schemas --strict --targetdir=build/test/schemas extension/schemas
	G_DEBUG=fatal-warnings GSETTINGS_BACKEND=memory DAYCAT_DIR=build/test gjs -m tests/tasks.js
	gjs -m tests/timeline.js
	python3 tests/layout.py
	unzip -tq $(BUNDLE)

install: test
	gnome-extensions install --print-uuid $(BUNDLE)
	gjs -m scripts/enable.js
