FROM node:22-bookworm-slim

# g++, python3, default-jdk; sudo to run submissions as slot users; tini as PID 1 so killed orphans are reaped
# (node as PID 1 doesn't reap them, and zombies keep counting toward their uid's task limit).
RUN apt-get update && apt-get install -y \
    g++ \
    python3 \
    default-jdk \
    sudo \
    tini \
    && rm -rf /var/lib/apt/lists/*

# Slot users: each job borrows one for its whole life (sandbox/exec.js), so jobs can't read or signal each other,
# and none can read /app, server/.env or /proc/<server pid>/environ. One per possible concurrent job:
# 3 queued executions (MAX_CONCURRENT) + 6 interactive runs (MAX_INTERACTIVE) in index.js.
# Each has its own group; `node` joins every slot group so it can hand a job dir (0770) to exactly one slot.
ARG SANDBOX_USERS=sandbox0,sandbox1,sandbox2,sandbox3,sandbox4,sandbox5,sandbox6,sandbox7,sandbox8
RUN for u in $(echo "$SANDBOX_USERS" | tr ',' ' '); do \
      groupadd --system "$u" \
      && useradd --system --gid "$u" --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$u" \
      && usermod -aG "$u" node || exit 1; \
    done

# `node` may run only the root-owned wrapper (outside /app), only as a slot user. No pty: stdio passes straight through.
RUN printf '%s\n' \
      'Defaults:node env_reset, !use_pty, !lecture' \
      'Defaults:node env_keep = "LANG LC_ALL JAVA_HOME"' \
      "node ALL=($SANDBOX_USERS) NOPASSWD: /usr/local/lib/devspaxe/run-limited.sh" \
      > /etc/sudoers.d/devspaxe-sandbox \
    && chmod 0440 /etc/sudoers.d/devspaxe-sandbox \
    && visudo -cf /etc/sudoers.d/devspaxe-sandbox

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .
RUN chmod +x sandbox/run-limited.sh \
    && install -D -o root -g root -m 0755 sandbox/run-limited.sh /usr/local/lib/devspaxe/run-limited.sh

# Run as unprivileged `node`. /app and /home/node are 750 so slot users cannot read them.
RUN chown -R node:node /app && chmod 750 /app /home/node
USER node

ENV PORT=5001
ENV NODE_ENV=production
# Run each job as its own slot user through the root-owned wrapper copy (see sandbox/exec.js).
ENV SANDBOX_USERS=$SANDBOX_USERS
ENV SANDBOX_WRAPPER=/usr/local/lib/devspaxe/run-limited.sh

EXPOSE 5001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 5001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "index.js"]
