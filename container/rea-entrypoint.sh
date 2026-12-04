#!/bin/sh
# Entrypoint: plain `rea`, except that `mcp` with REA_IDLE_TIMEOUT set (e.g. 2h, 30m, 900)
# runs behind idle-proxy.mjs, which stops the server after that long without MCP traffic.
if [ "$#" -eq 1 ] && [ "$1" = mcp ] && [ -n "${REA_IDLE_TIMEOUT:-}" ] && [ "$REA_IDLE_TIMEOUT" != 0 ]; then
  exec node /opt/rea/idle-proxy.mjs "$REA_IDLE_TIMEOUT"
fi
exec rea "$@"
