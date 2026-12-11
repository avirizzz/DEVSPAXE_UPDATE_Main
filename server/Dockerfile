# Use Debian-based Node image as the base
FROM node:22-bookworm-slim

# Install compilation dependencies: g++ (C++), python3 (Python), and default-jdk (Java),
# plus sudo so the server can run submissions as a separate OS user (below).
RUN apt-get update && apt-get install -y \
    g++ \
    python3 \
    default-jdk \
    sudo \
    && rm -rf /var/lib/apt/lists/*

# Submitted code runs as `sandbox`, not as the server's `node` user, so it
# can't read the app directory (/app is 750 below), server/.env, or
# /proc/<server pid>/environ (GROQ_API_KEY, SUPABASE_*). No home, no shell.
RUN groupadd --system sandbox \
    && useradd --system --gid sandbox --no-create-home --home-dir /nonexistent \
       --shell /usr/sbin/nologin sandbox

# `node` may run exactly one command as `sandbox`: the root-owned resource
# wrapper, kept outside /app so `sandbox` can execute it. No password, no
# pty (so the program stays in sudo's process group, which is how the
# server kills it), and a reset environment keeping only what's listed.
RUN printf '%s\n' \
      'Defaults:node env_reset, !use_pty, !lecture' \
      'Defaults:node env_keep = "LANG LC_ALL JAVA_HOME"' \
      'node ALL=(sandbox) NOPASSWD: /usr/local/lib/devspaxe/run-limited.sh' \
      > /etc/sudoers.d/devspaxe-sandbox \
    && chmod 0440 /etc/sudoers.d/devspaxe-sandbox \
    && visudo -cf /etc/sudoers.d/devspaxe-sandbox

# Set working directory
WORKDIR /app

# Copy package files and install dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# Copy the rest of the backend code
COPY . .
RUN chmod +x sandbox/run-limited.sh \
    && install -D -o root -g root -m 0755 sandbox/run-limited.sh /usr/local/lib/devspaxe/run-limited.sh

# Run as a dedicated, unprivileged user. Previously this container ran
# everything — the Express server AND every submitted code execution — as
# root (the image's default), so any code-execution compromise had root
# in the container from the start, with read/write access to this whole
# app directory and full env var visibility. `node` already provides an
# unprivileged `node` user in this base image.
# /app 750 and /home/node 750: the `sandbox` user (not in group `node`)
# can't list or read anything under either.
RUN chown -R node:node /app && chmod 750 /app /home/node
USER node

# Set environment variables
ENV PORT=5001
ENV NODE_ENV=production
# Run submissions as `sandbox` through the root-owned wrapper copy (see sandbox/exec.js).
ENV SANDBOX_USER=sandbox
ENV SANDBOX_WRAPPER=/usr/local/lib/devspaxe/run-limited.sh

# Expose the API port
EXPOSE 5001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 5001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Start the server
CMD ["node", "index.js"]
