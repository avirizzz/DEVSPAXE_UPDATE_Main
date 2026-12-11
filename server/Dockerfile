FROM node:22-bookworm-slim

# g++, python3, default-jdk, plus sudo to run submissions as a separate OS user
RUN apt-get update && apt-get install -y \
    g++ \
    python3 \
    default-jdk \
    sudo \
    && rm -rf /var/lib/apt/lists/*

# Submitted code runs as `sandbox`, not `node`, so it cannot read /app, server/.env or /proc/<pid>/environ. No home, no shell.
RUN groupadd --system sandbox \
    && useradd --system --gid sandbox --no-create-home --home-dir /nonexistent \
       --shell /usr/sbin/nologin sandbox

# `node` may run only the root-owned wrapper (outside /app) as `sandbox`. No pty, so the program stays in sudo's process group for kill.
RUN printf '%s\n' \
      'Defaults:node env_reset, !use_pty, !lecture' \
      'Defaults:node env_keep = "LANG LC_ALL JAVA_HOME"' \
      'node ALL=(sandbox) NOPASSWD: /usr/local/lib/devspaxe/run-limited.sh' \
      > /etc/sudoers.d/devspaxe-sandbox \
    && chmod 0440 /etc/sudoers.d/devspaxe-sandbox \
    && visudo -cf /etc/sudoers.d/devspaxe-sandbox

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .
RUN chmod +x sandbox/run-limited.sh \
    && install -D -o root -g root -m 0755 sandbox/run-limited.sh /usr/local/lib/devspaxe/run-limited.sh

# Run as unprivileged `node`. /app and /home/node are 750 so `sandbox` cannot read them.
RUN chown -R node:node /app && chmod 750 /app /home/node
USER node

ENV PORT=5001
ENV NODE_ENV=production
# Run submissions as `sandbox` through the root-owned wrapper copy (see sandbox/exec.js).
ENV SANDBOX_USER=sandbox
ENV SANDBOX_WRAPPER=/usr/local/lib/devspaxe/run-limited.sh

EXPOSE 5001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 5001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "index.js"]
