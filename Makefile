UUID := daycat@local
BUNDLE := build/$(UUID).shell-extension.zip

.PHONY: pack test install calendar-deps test-calendar

pack: calendar-deps
	mkdir -p build
	glib-compile-schemas --strict --dry-run extension/schemas
	python3 scripts/pack.py

calendar-deps:
	/usr/bin/python3 scripts/calendar_deps.py
	GI_TYPELIB_PATH="$(CURDIR)/build/typelibs" PYTHONPATH=extension /usr/bin/python3 -B -c 'import runpy; runpy.run_path("extension/calendar.py")'

test-calendar: calendar-deps
	bash tests/calendar.sh

test: pack
	bash -n restart.sh
	bash -n symulate.sh
	gjs -m tests/modules.js extension/*.js scripts/*.js
	mkdir -p build/test/schemas
	glib-compile-schemas --strict --targetdir=build/test/schemas extension/schemas
	G_DEBUG=fatal-warnings GSETTINGS_BACKEND=memory DAYCAT_DIR=build/test gjs -m tests/tasks.js
	gjs -m tests/timeline.js
	gjs -m tests/contexts.js
	PYTHONPATH=extension /usr/bin/python3 -B tests/focus.py
	python3 tests/layout.py
	unzip -tq $(BUNDLE)
	unzip -p $(BUNDLE) prefs.js | grep -Fq "app/$$(unzip -p $(BUNDLE) revision)/prefs.js"
	unzip -p $(BUNDLE) 'app/*/prefs.js' | cmp - extension/prefs.js

install: test
	gnome-extensions install $(BUNDLE)
	gjs -m scripts/enable.js
