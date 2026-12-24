UUID := daycat@local
BUNDLE := build/$(UUID).shell-extension.zip
SOURCES := $(wildcard extension/*.js extension/*.css extension/*.json extension/schemas/*.xml)

.PHONY: pack test install

pack: $(BUNDLE)

$(BUNDLE): $(SOURCES) Makefile
	mkdir -p build
	glib-compile-schemas --strict --dry-run extension/schemas
	gnome-extensions pack --force --out-dir=build --extra-source=agenda.js \
		--extra-source=timeline.js --extra-source=tasks.js extension

test: pack
	mkdir -p build/test/schemas
	glib-compile-schemas --strict --targetdir=build/test/schemas extension/schemas
	G_DEBUG=fatal-warnings GSETTINGS_BACKEND=memory DAYCAT_DIR=build/test gjs -m tests/tasks.js
	gjs -m tests/timeline.js
	python3 tests/layout.py
	unzip -tq $(BUNDLE)

install: test
	gnome-extensions install --print-uuid $(BUNDLE)
	gjs -m scripts/enable.js
