#!/bin/sh
# Stand-in for pwsh in tests: echoes the job type back, or fails on request.
input=$(cat)
case "$input" in
  *'"identity":"fail@'*) echo '{"ok":false,"error":"The operation could not be performed because object couldn'"'"'t be found."}' ;;
  *'"type":"exo.getMailbox"'*) echo 'WARNING: noise first'; echo '{"ok":true,"result":{"primary":"a@kk.org","addresses":["SMTP:a@kk.org"]}}' ;;
  *) echo "{\"ok\":true,\"result\":null,\"argc\":$#}" ;;
esac
