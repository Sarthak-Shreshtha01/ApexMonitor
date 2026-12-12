# Backup/restore tools for ApexMonitor: pg_dump/pg_restore (16), mongodump/mongorestore, rclone.
FROM alpine:3.20
RUN apk add --no-cache bash postgresql16-client mongodb-tools rclone ca-certificates tzdata
COPY backup.sh restore.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh
WORKDIR /backups
CMD ["backup.sh", "--loop"]
