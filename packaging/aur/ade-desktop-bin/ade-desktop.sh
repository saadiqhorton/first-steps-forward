#!/bin/sh
# ADE Desktop already selects the libsecret password store itself (desktop/main/index.ts), and
# Electron picks Wayland or X11 on its own, so this only runs the app and passes arguments through.
exec /opt/ade-desktop/ade-desktop "$@"
