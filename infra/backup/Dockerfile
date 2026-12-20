# syntax=docker/dockerfile:1
# Nightly encrypted Postgres backups (pg_dump custom format, encrypted with age).
FROM postgres:16-bookworm
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then sed -i "s|http://|https://|g" /etc/apt/sources.list.d/*; echo "Acquire::https::CAInfo \"/run/secrets/extra_ca\";" > /etc/apt/apt.conf.d/99extra-ca; fi \
 && if [ -f /run/secrets/extra_ca ]; then cp /run/secrets/extra_ca /usr/local/share/ca-certificates/extra.crt && update-ca-certificates; fi \
 && apt-get update && apt-get install -y --no-install-recommends age \
 && rm -rf /var/lib/apt/lists/* /usr/local/share/ca-certificates/extra.crt /etc/apt/apt.conf.d/99extra-ca
COPY backup.sh restore.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh
USER postgres
CMD ["/usr/local/bin/backup.sh", "loop"]
